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
using System.Windows.Forms;

static class Studio {
    internal const string AppTitle="Generation Studio";
    static Rectangle area=new Rectangle(0,0,1280,800);
    static void Check(bool ok,string message){if(!ok)throw new Exception(message);}
    static void Invoke(ReadyPopup popup,string name,EventArgs arg){
        typeof(ReadyPopup).GetMethod(name,BindingFlags.Instance|BindingFlags.NonPublic).Invoke(popup,new object[]{arg});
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
            using(var p=ReadyPopup.Parse("studio:ready:"+new string('Z',48)+":image:",area,96)){
                var watch=System.Diagnostics.Stopwatch.StartNew();
                Invoke(p,"OnShown",EventArgs.Empty);
                while(!p.IsDisposed&&watch.ElapsedMilliseconds<9500){
                    Application.DoEvents();
                    System.Threading.Thread.Sleep(15);
                }
                Check(p.IsDisposed&&watch.ElapsedMilliseconds>=6500,"Expiry failed");
            }
            Console.WriteLine("Passed hidden rendering, JPEG and message limits, click, dismiss, expiry and DPI scaling.");
            return 0;
        }catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
    }
}
'@ | Set-Content -LiteralPath $test -Encoding utf8
& $cs /nologo /t:exe /codepage:65001 "/out:$exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll $test (Join-Path $PSScriptRoot 'ReadyPopup.cs')
if($LASTEXITCODE -ne 0){throw 'Could not compile popup checks'}
& $exe
if($LASTEXITCODE -ne 0){throw 'Popup checks failed'}

