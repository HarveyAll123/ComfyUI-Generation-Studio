using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;

// Chromium can throttle the page's own timers while its parent window is hidden.
internal sealed class ReadyWatch : IDisposable {
    readonly Timer timer=new Timer{Interval=2700};
    readonly Func<Task> dispatch;
    bool busy,tracking,background;
    internal ReadyWatch(Func<Task> send){
        dispatch=send;
        timer.Tick+=Tick;
    }
    internal void Track(bool value){tracking=value;timer.Enabled=tracking&&background;}
    internal void Background(bool value){background=value;timer.Enabled=tracking&&background;}
    async void Tick(object sender,EventArgs e){
        if(busy||!timer.Enabled)return;
        busy=true;
        try{await dispatch();}
        finally{busy=false;}
    }
    public void Dispose(){timer.Dispose();}
}

// The focused window alone cannot tell whether Studio is covered. Two snapped
// windows can obscure it together. Measure only when delivering a chat alert.
internal static class StudioVisibility {
    const int Prev=3,ExStyle=-20,Transparent=0x20,Layered=0x80000;
    const int ExtendedBounds=9,Cloaked=14;
    [StructLayout(LayoutKind.Sequential)]
    struct Bounds {
        internal int Left,Top,Right,Bottom;
        internal Rectangle Rect {get{return Rectangle.FromLTRB(Left,Top,Right,Bottom);}}
    }
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,int relation);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Bounds bounds);
    [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr hwnd,int index);
    [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr hwnd,out uint key,out byte alpha,out uint flags);
    [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr hwnd,IntPtr region);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int left,int top,int right,int bottom);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attribute,out Bounds bounds,int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attribute,out int value,int size);

    static bool Hidden(IntPtr hwnd){
        int state;
        return !IsWindowVisible(hwnd)||IsIconic(hwnd)||
            (DwmGetWindowAttribute(hwnd,Cloaked,out state,sizeof(int))==0&&state!=0);
    }
    static bool Opaque(IntPtr hwnd){
        int style=GetWindowLongW(hwnd,ExStyle);
        if((style&Transparent)!=0)return false;
        if((style&Layered)==0)return true;
        uint key,flags;
        byte alpha;
        // Unknown per-pixel alpha and color-keyed overlays may leave content visible.
        return GetLayeredWindowAttributes(hwnd,out key,out alpha,out flags)&&flags==2&&alpha==255;
    }
    static IEnumerable<Region> Above(IntPtr studio,Rectangle target,IntPtr ignore){
        var visited=new HashSet<IntPtr>{studio};
        for(IntPtr h=GetWindow(studio,Prev);h!=IntPtr.Zero&&visited.Add(h);h=GetWindow(h,Prev)){
            Bounds outer,frame;
            if(h==ignore||Hidden(h)||!GetWindowRect(h,out outer)||!outer.Rect.IntersectsWith(target)||!Opaque(h))continue;
            // DWM's frame omits resize margins and shadows. A custom shape,
            // if present, is relative to the original outer window rectangle.
            var rect=DwmGetWindowAttribute(h,ExtendedBounds,out frame,16)==0?frame.Rect:outer.Rect;
            if(!rect.IntersectsWith(target))continue;
            using(var region=new Region(rect)){
                IntPtr shape=CreateRectRgn(0,0,0,0);
                if(shape!=IntPtr.Zero)try{
                    int type=GetWindowRgn(h,shape);
                    if(type==1)continue; // NULLREGION
                    if(type>1)using(var clip=Region.FromHrgn(shape)){
                        clip.Translate(outer.Left,outer.Top);
                        region.Intersect(clip);
                    }
                }finally{DeleteObject(shape);}
                yield return region;
            }
        }
    }
    internal static bool Covered(Rectangle client,IEnumerable<Rectangle> screens,IEnumerable<Region> above){
        using(var visible=new Region())
        using(var unit=new Matrix()){
            visible.MakeEmpty();
            foreach(var bounds in screens)visible.Union(bounds);
            visible.Intersect(client);
            foreach(var window in above){
                visible.Exclude(window);
                if(visible.GetRegionScans(unit).Length==0)return true;
            }
            return visible.GetRegionScans(unit).Length==0;
        }
    }
    internal static bool Covered(IntPtr hwnd,Rectangle client,IntPtr ignore){
        try{
            return Hidden(hwnd)||Covered(client,Array.ConvertAll(Screen.AllScreens,s=>s.Bounds),Above(hwnd,client,ignore));
        }catch(ExternalException){}catch(ArgumentException){}
        return false;
    }
}

// An unowned tool window stays visible when Studio is minimized. No shell notification
// history, file paths, or on-disk thumbnail cache are involved.
internal sealed class ReadyPopup : Form {
    const int MaxEncoded=180000;
    readonly Timer expiry=new Timer();
    readonly Bitmap thumbnail;
    readonly float scale;
    readonly string heading,kind,action;
    readonly Rectangle dismiss;
    readonly string token;
    bool hover;
    internal event Action<string> OpenResult;
    internal event Action<string> ChatShown;

    internal static ReadyPopup Parse(string message,Rectangle area,int dpi,bool background=false){
        if(message==null||message.Length>MaxEncoded+68||!message.StartsWith("studio:ready:",StringComparison.Ordinal))return null;
        string[] fields=message.Split(new[]{':'},5);
        if(fields.Length!=5||fields[2].Length<1||fields[2].Length>48||fields[4].Length>MaxEncoded)return null;
        // Only these ASCII characters can reach the click event sent back to the page.
        foreach(char c in fields[2])
            if(!(c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9'||c=='-'))return null;
        switch(fields[3]){
            case "image":case "video":break;
            case "audio":case "failed":case "chat":case "chatfailed":
                if(fields[4].Length!=0)return null;
                break;
            default:return null;
        }
        return new ReadyPopup(fields[2],fields[3],fields[4],area,dpi,background);
    }

    static Bitmap Decode(string data){
        if(data.Length==0||!data.StartsWith("/9j/",StringComparison.Ordinal))return null;
        try{
            byte[] jpeg=Convert.FromBase64String(data);
            if(jpeg.Length<4||jpeg[jpeg.Length-2]!=0xff||jpeg[jpeg.Length-1]!=0xd9)return null;
            using(var stream=new MemoryStream(jpeg,false))
            // Delay pixel decoding until after checking dimensions. The page sends 144px JPEGs.
            using(var image=Image.FromStream(stream,false,false)){
                if(image.RawFormat.Guid!=ImageFormat.Jpeg.Guid||image.Width>512||image.Height>512)return null;
                return new Bitmap(image);
            }
        }catch(FormatException){}catch(ArgumentException){}catch(OutOfMemoryException){}
        catch(System.Runtime.InteropServices.ExternalException){}
        return null;
    }

    ReadyPopup(string id,string kind,string data,Rectangle area,int dpi,bool background){
        token=id;
        this.kind=kind;
        heading=kind=="failed"?"Generation failed":kind=="chatfailed"?"Chat failed":kind=="chat"?"Chat reply ready":
            kind=="audio"?"Audio ready":kind=="video"?"Video ready":"Image ready";
        action=kind=="failed"?"Open queue":(kind=="chat"||kind=="chatfailed")?"Open Chat":null;
        Text=AccessibleName=Studio.AppTitle+" · "+heading;
        AccessibleDescription=(action??"Open Studio")+". Click the X to dismiss.";
        FormBorderStyle=FormBorderStyle.None;
        StartPosition=FormStartPosition.Manual;
        ShowInTaskbar=false;ShowIcon=false;TopMost=true;
        BackColor=Color.FromArgb(25,27,31);
        DoubleBuffered=true;Cursor=Cursors.Hand;
        AutoScaleMode=AutoScaleMode.None;
        scale=Math.Min(dpi/96f,Math.Min(area.Width/326f,area.Height/120f));
        Func<int,int> z=n=>(int)Math.Round(n*scale);
        Size=new Size(z(290),z(84));
        Location=new Point(area.Right-Width-z(18),area.Bottom-Height-z(18));
        dismiss=new Rectangle(z(244),z(22),z(40),z(40));
        using(var outline=RoundRect(0,0,Width,Height,14*scale))Region=new Region(outline);
        thumbnail=Decode(data);
        expiry.Interval=background?15000:7000;
        expiry.Tick+=delegate{Close();};
    }
    protected override bool ShowWithoutActivation{get{return true;}}
    protected override CreateParams CreateParams{
        get{
            var p=base.CreateParams;
            p.ExStyle|=0x08000000|0x80; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
            return p;
        }
    }
    protected override void OnShown(EventArgs e){
        base.OnShown(e);
        if(IsDisposed)return;
        expiry.Start();
        var shown=ChatShown;
        if(kind=="chat"&&shown!=null)shown(token);
    }
    protected override void Dispose(bool disposing){
        if(disposing){expiry.Dispose();if(thumbnail!=null)thumbnail.Dispose();}
        base.Dispose(disposing);
    }
    protected override void OnMouseMove(MouseEventArgs e){
        base.OnMouseMove(e);
        bool over=dismiss.Contains(e.Location);
        if(hover!=over){hover=over;Invalidate(dismiss);}
    }
    protected override void OnMouseLeave(EventArgs e){base.OnMouseLeave(e);hover=false;Invalidate(dismiss);}
    protected override void OnMouseClick(MouseEventArgs e){
        base.OnMouseClick(e);
        if(e.Button!=MouseButtons.Left||IsDisposed)return;
        var open=OpenResult;
        Close();
        if(!dismiss.Contains(e.Location)&&open!=null)open(token);
    }

    static GraphicsPath RoundRect(float x,float y,float w,float h,float r){
        float d=r*2;
        var path=new GraphicsPath();
        path.AddArc(x,y,d,d,180,90);
        path.AddArc(x+w-d,y,d,d,270,90);
        path.AddArc(x+w-d,y+h-d,d,d,0,90);
        path.AddArc(x,y+h-d,d,d,90,90);
        path.CloseFigure();
        return path;
    }
    protected override void OnPaint(PaintEventArgs e){
        base.OnPaint(e);
        var g=e.Graphics;
        g.ScaleTransform(scale,scale);
        g.SmoothingMode=SmoothingMode.AntiAlias;
        using(var border=new Pen(Color.FromArgb(63,66,73)))
        using(var shape=RoundRect(.5f,.5f,289,83,14))g.DrawPath(border,shape);
        if(thumbnail!=null){
            var state=g.Save();
            using(var mask=RoundRect(14,14,56,56,10))g.SetClip(mask);
            g.InterpolationMode=InterpolationMode.HighQualityBicubic;
            int side=Math.Min(thumbnail.Width,thumbnail.Height);
            g.DrawImage(thumbnail,new Rectangle(14,14,56,56),(thumbnail.Width-side)/2,(thumbnail.Height-side)/2,side,side,GraphicsUnit.Pixel);
            g.Restore(state);
        }
        var badge=g.Save();
        if(thumbnail==null)g.TranslateTransform(42,42);
        else{g.TranslateTransform(65,63);g.ScaleTransform(.55f,.55f);}
        using(var edge=new SolidBrush(BackColor))g.FillEllipse(edge,-24,-24,48,48);
        bool failed=kind=="failed"||kind=="chatfailed";
        var color=failed?Color.FromArgb(255,113,123):kind=="chat"?Color.FromArgb(208,250,101):Color.FromArgb(139,236,148);
        using(var dot=new SolidBrush(color))g.FillEllipse(dot,-20,-20,40,40);
        using(var pen=new Pen(BackColor,kind=="chat"?2.1f:3.5f){StartCap=LineCap.Round,EndCap=LineCap.Round,LineJoin=LineJoin.Round}){
            if(failed){
                g.DrawLine(pen,-7,-7,7,7);g.DrawLine(pen,-7,7,7,-7);
            }else if(kind=="chat"){
                g.DrawPolygon(pen,new[]{new Point(-10,-8),new Point(10,-8),new Point(10,6),
                    new Point(-3,6),new Point(-9,11),new Point(-9,6),new Point(-10,6)});
                g.DrawLine(pen,-5,-3,5,-3);g.DrawLine(pen,-5,1,2,1);
            }else g.DrawLines(pen,new[]{new Point(-8,0),new Point(-2,6),new Point(9,-6)});
        }
        g.Restore(badge);
        using(var label=new Font("Segoe UI",13,FontStyle.Regular,GraphicsUnit.Pixel))
        using(var muted=new SolidBrush(Color.FromArgb(178,184,195)))g.DrawString(action??Studio.AppTitle,label,muted,83,action==null?18:45);
        using(var title=new Font("Segoe UI",action==null?17:16,FontStyle.Bold,GraphicsUnit.Pixel))
            g.DrawString(heading,title,Brushes.White,82,action==null?38:19);
        if(hover)using(var fill=new SolidBrush(Color.FromArgb(51,54,61)))g.FillEllipse(fill,248,26,32,32);
        using(var cross=new Pen(hover?Color.White:Color.FromArgb(180,186,197),1.7f){StartCap=LineCap.Round,EndCap=LineCap.Round}){
            g.DrawLine(cross,259,37,269,47);
            g.DrawLine(cross,269,37,259,47);
        }
    }
}
