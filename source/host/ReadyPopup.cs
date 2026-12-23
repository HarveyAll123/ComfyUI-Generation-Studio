using System;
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

// An unowned tool window stays visible when Studio is minimized. No shell notification
// history, file paths, or on-disk thumbnail cache are involved.
internal sealed class ReadyPopup : Form {
    const int MaxEncoded=180000;
    readonly Timer expiry=new Timer();
    readonly Bitmap thumbnail;
    readonly float scale;
    readonly string heading;
    readonly Rectangle dismiss;
    readonly string token;
    bool hover;
    internal event Action<string> OpenResult;

    internal static ReadyPopup Parse(string message,Rectangle area,int dpi,bool background=false){
        if(message==null||message.Length>MaxEncoded+68||!message.StartsWith("studio:ready:",StringComparison.Ordinal))return null;
        string[] fields=message.Split(new[]{':'},5);
        if(fields.Length!=5||fields[2].Length<1||fields[2].Length>48||fields[4].Length>MaxEncoded)return null;
        // Only these ASCII characters can reach the click event sent back to the page.
        foreach(char c in fields[2])
            if(!(c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9'||c=='-'))return null;
        if(fields[3]!="image"&&fields[3]!="video")return null;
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
        heading=kind=="video"?"Video ready":"Image ready";
        Text=AccessibleName=Studio.AppTitle+" · "+heading;
        AccessibleDescription="Click to open Studio. Click the X to dismiss.";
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
    protected override void OnShown(EventArgs e){base.OnShown(e);expiry.Start();}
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
        using(var green=new SolidBrush(Color.FromArgb(139,236,148)))g.FillEllipse(green,-20,-20,40,40);
        using(var check=new Pen(BackColor,3.5f){StartCap=LineCap.Round,EndCap=LineCap.Round,LineJoin=LineJoin.Round})
            g.DrawLines(check,new[]{new Point(-8,0),new Point(-2,6),new Point(9,-6)});
        g.Restore(badge);
        using(var label=new Font("Segoe UI",13,FontStyle.Regular,GraphicsUnit.Pixel))
        using(var muted=new SolidBrush(Color.FromArgb(178,184,195)))g.DrawString(Studio.AppTitle,label,muted,83,18);
        using(var title=new Font("Segoe UI",17,FontStyle.Bold,GraphicsUnit.Pixel))g.DrawString(heading,title,Brushes.White,82,38);
        if(hover)using(var fill=new SolidBrush(Color.FromArgb(51,54,61)))g.FillEllipse(fill,248,26,32,32);
        using(var cross=new Pen(hover?Color.White:Color.FromArgb(180,186,197),1.7f){StartCap=LineCap.Round,EndCap=LineCap.Round}){
            g.DrawLine(cross,259,37,269,47);
            g.DrawLine(cross,269,37,259,47);
        }
    }
}
