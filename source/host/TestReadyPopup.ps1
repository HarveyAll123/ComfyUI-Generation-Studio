# Run in PowerShell 7 from any directory. No app, backend or visible popup required.
$ErrorActionPreference='Stop'
$proof=Join-Path $PSScriptRoot 'proof'
$null=[System.IO.Directory]::CreateDirectory($proof)
$cs="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$test=Join-Path $proof 'CheckReadyPopup.cs'
$exe=Join-Path $proof 'CheckReadyPopup.exe'
@'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

static class Studio {
    internal const string AppTitle="Generation Studio";
    static Rectangle area=new Rectangle(0,0,1280,800);
    static void Check(bool ok,string message){if(!ok)throw new Exception(message);}
    static void Invoke(ReadyPopup popup,string name,EventArgs arg){
        typeof(ReadyPopup).GetMethod(name,BindingFlags.Instance|BindingFlags.NonPublic).Invoke(popup,new object[]{arg});
    }
    static void Pump(int milliseconds){
        var watch=System.Diagnostics.Stopwatch.StartNew();
        while(watch.ElapsedMilliseconds<milliseconds){
            Application.DoEvents();
            System.Threading.Thread.Sleep(12);
        }
    }
    static void Background(){
        int pulses=0;
        var blocked=new TaskCompletionSource<bool>();
        using(var watch=new ReadyWatch(()=>{pulses++;return blocked.Task;}))
        using(var small=ReadyPopup.Parse("studio:ready:Bg:image:",new Rectangle(-600,-100,600,400),240,true))
        using(var foreground=ReadyPopup.Parse("studio:ready:Fg:video:",area,96)){
            var flags=BindingFlags.Instance|BindingFlags.NonPublic;
            var timer=(Timer)typeof(ReadyWatch).GetField("timer",flags).GetValue(watch);
            Check(timer.Interval==2700&&!timer.Enabled,"Idle background ticker");
            watch.Track(true);
            Check(!timer.Enabled,"Tracking while foregrounded");
            watch.Background(true);
            Check(timer.Enabled,"Tracked jobs must enable the minimized timer");
            Check(new Rectangle(-600,-100,600,400).Contains(small.Bounds),"Small secondary monitor");
            Check((bool)typeof(ReadyPopup).GetProperty("ShowWithoutActivation",flags).GetValue(small,null),"Activation");
            var cp=(CreateParams)typeof(ReadyPopup).GetProperty("CreateParams",flags).GetValue(small,null);
            Check((cp.ExStyle&0x08000000)!=0&&small.TopMost&&small.Owner==null,"Non-activating standalone window");
            Invoke(small,"OnShown",EventArgs.Empty);
            Invoke(foreground,"OnShown",EventArgs.Empty);
            Pump(5800);
            Check(pulses==1,"Background dispatch overlapped");
            blocked.SetResult(true);
            Pump(2800);
            Check(pulses==2,"Background dispatch did not resume");
            Check(foreground.IsDisposed&&!small.IsDisposed,"Popup expiry while foregrounded");
            watch.Background(false);
            Check(!timer.Enabled,"Restoring must stop polling");
            watch.Background(true);
            watch.Track(false);
            Pump(5100);
            Check(pulses==2&&!timer.Enabled&&!small.IsDisposed,"Unwatch or hidden expiry failed");
            Pump(2100);
            Check(small.IsDisposed,"Hidden popup did not expire");
        }
    }
    static string Red(int width){
        using(var image=new Bitmap(width,144))
        using(var g=Graphics.FromImage(image))
        using(var stream=new MemoryStream()){
            g.Clear(Color.Red);image.Save(stream,ImageFormat.Jpeg);return Convert.ToBase64String(stream.ToArray());
        }
    }
    static void Test(string data,int dpi,bool thumbnail,bool dismiss){
        string message="studio:ready:Az-6:"+(dismiss?"image":"video")+":"+data;
        using(var p=ReadyPopup.Parse(message,area,dpi)){
            Check(p!=null&&!p.Visible&&!p.ShowInTaskbar&&p.TopMost&&area.Contains(p.Bounds),"Popup style or location");
            Check(p.Text.EndsWith(dismiss?"Image ready":"Video ready"),"Wrong media type");
            using(var frame=new Bitmap(p.Width,p.Height))
            using(var g=Graphics.FromImage(frame)){
                Invoke(p,"OnPaint",new PaintEventArgs(g,p.ClientRectangle));
                var pixel=frame.GetPixel(42*dpi/96,30*dpi/96);
                Check(thumbnail?pixel.R>225&&pixel.G<35:pixel.G>205&&pixel.R<170,"Bad thumbnail or hidden status");
            }
            string received=null;
            p.OpenResult+=token=>received=token;
            Invoke(p,"OnMouseClick",new MouseEventArgs(MouseButtons.Left,1,(dismiss?265:100)*dpi/96,40*dpi/96,0));
            Check(p.IsDisposed&&received==(dismiss?null:"Az-6"),"Incorrect click or dismiss");
        }
    }
    static void Coverage(){
        var monitors=new[]{area,new Rectangle(-1280,0,1280,800)};
        var client=new Rectangle(-400,100,800,460);
        using(var left=new Region(new Rectangle(-500,0,500,600)))
        using(var right=new Region(new Rectangle(0,0,600,600)))
        using(var single=new Region(new Rectangle(-410,20,900,600))){
            Check(!StudioVisibility.Covered(client,monitors,new Region[0]),"Unobstructed studio");
            Check(!StudioVisibility.Covered(client,monitors,new[]{left}),"A partially covered client should stay quiet");
            Check(StudioVisibility.Covered(client,monitors,new[]{single}),"Single covering window");
            Check(StudioVisibility.Covered(client,monitors,new[]{left,right}),"Multiple covering windows");
            right.Exclude(new Rectangle(130,200,1,20));
            Check(!StudioVisibility.Covered(client,monitors,new[]{left,right}),"A gap between windows is visible");
            Check(StudioVisibility.Covered(new Rectangle(-100,100,200,100),new[]{area},new[]{right}),"Off-screen edge");
        }
    }
    static void Notice(string kind,string label,string action){
        string message="studio:ready:Bg:"+kind+":";
        Check(ReadyPopup.Parse(message+Red(144),area,96)==null,"Private notification must reject media");
        using(var p=ReadyPopup.Parse(message,area,144,true)){
            Check(p!=null&&!p.Visible&&p.Text.EndsWith(label),"Wrong notification title");
            Check(p.AccessibleDescription.StartsWith(action),"Wrong notification action");
            string shown=null;
            p.ChatShown+=token=>shown=token;
            Check(shown==null,"No event before display");
            Invoke(p,"OnShown",EventArgs.Empty);
            Check(shown==(kind=="chat"?"Bg":null),"Only chat replies should fire a chat alert");
            using(var frame=new Bitmap(p.Width,p.Height))
            using(var g=Graphics.FromImage(frame)){
                Invoke(p,"OnPaint",new PaintEventArgs(g,p.ClientRectangle));
                var pixel=frame.GetPixel(63,44);
                if(kind=="failed"||kind=="chatfailed"){
                    Check(pixel.R>230&&pixel.G<130,"Missing red failure badge");
                    Check(frame.GetPixel(63,63).R<60&&frame.GetPixel(55,55).R<60&&frame.GetPixel(70,55).R<60,"Missing failure cross");
                }
                if(kind=="chat"){
                    Check(pixel.G>230&&pixel.R>180,"Missing Chat badge");
                    Check(frame.GetPixel(63,51).R<60&&frame.GetPixel(48,62).R<60,"Missing Chat bubble");
                }
            }
            string received=null;
            p.OpenResult+=token=>received=token;
            Invoke(p,"OnMouseClick",new MouseEventArgs(MouseButtons.Left,1,120,50,0));
            Check(p.IsDisposed&&received=="Bg","Notification did not activate");
        }
    }
    [STAThread] static int Main(){
        try{
            foreach(var bad in new[]{null,"","studio:ready::image:","studio:ready:x':image:","studio:ready:x\n:image:",
                "studio:ready:abc:other:","studio:ready:abc:image","studio:ready:"+new string('z',49)+":video:",
                "studio:ready:X:video:"+new string('A',180001)})Check(ReadyPopup.Parse(bad,area,96)==null,"Unsafe message accepted");
            Test("",96,false,false);
            Test("",144,false,true);
            Test(Red(144),96,true,true);
            Test(Red(144),192,true,false);
            Test("/9j/wrong",96,false,false);
            Test("/9j/AAAA",96,false,true);
            Test(Red(513),96,false,true);
            using(var p=ReadyPopup.Parse("studio:ready:"+new string('Z',48)+":image:",area,96))
                Check(p!=null,"Maximum token length");
            Coverage();
            Notice("failed","Generation failed","Open queue");
            Notice("chatfailed","Chat failed","Open Chat");
            Notice("chat","Chat reply ready","Open Chat");
            Notice("audio","Audio ready","Open Studio");
            Background();
            Console.WriteLine("Passed coverage, generation and chat failures, chat alert, audio, rendering, JPEG and message limits, click, dismiss, background polling, expiry and DPI.");
            return 0;
        }catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
    }
}
'@ | Set-Content -LiteralPath $test -Encoding utf8
& $cs /nologo /t:exe /codepage:65001 "/out:$exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll $test (Join-Path $PSScriptRoot 'ReadyPopup.cs')
if($LASTEXITCODE -ne 0){throw 'Could not compile popup checks'}
& $exe
if($LASTEXITCODE -ne 0){throw 'Popup checks failed'}

