using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Generation Studio")]
[assembly: AssemblyProduct("Generation Studio")]
[assembly: AssemblyDescription("Local image and video generation with ComfyUI")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

internal static class Studio {
    internal const string AppID = "Local.GenerationStudio";
    internal const string AppTitle = "Generation Studio";
    internal const string Guide = "https://docs.comfy.org/installation/system_requirements";
    internal const string Download = "https://www.comfy.org/download";
    internal const string Runtime = "https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download";
    internal const string Page = "/extensions/local_generation_studio/index.html";
    internal static readonly string Bin = AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string Setup = Path.Combine(Bin,"SetupStudio.exe");
    internal static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    internal static readonly string Proof = Path.GetFullPath(Path.Combine(Bin,@"..\host\proof"));
    internal static bool Verify;
    internal static int ExitCode;
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    internal static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("dwmapi.dll")] internal static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] internal static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] internal static extern bool ShowWindowAsync(IntPtr h, int n);
    [DllImport("user32.dll")] internal static extern bool ShowWindow(IntPtr h, int n);
    [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] internal static extern int GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] internal static extern bool AllowSetForegroundWindow(int pid);
    // Keep Windows' workspace coordinates intact across normal and maximized states.
    [StructLayout(LayoutKind.Sequential)]
    internal struct Placement {
        internal int length,flags,show,minX,minY,maxX,maxY,left,top,right,bottom;
    }
    [DllImport("user32.dll")] internal static extern bool GetWindowPlacement(IntPtr h,ref Placement placement);
    [DllImport("user32.dll")] internal static extern bool SetWindowPlacement(IntPtr h,ref Placement placement);

    internal static void Log(string s) {
        if(!Verify)return;
        try{Directory.CreateDirectory(Proof);File.AppendAllText(Path.Combine(Proof,"checks.txt"),DateTime.Now.ToString("s")+" "+s+Environment.NewLine);}catch{}
    }
    [STAThread]
    public static int Main(string[] args) {
        Verify=args.Length==1 && args[0]=="--verify";
        ExitCode=Verify?2:0;
        SetCurrentProcessExplicitAppUserModelID(AppID);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string key=@"Local\"+AppID+(Verify?".Test":"");
        bool first;
        using(var wake=new EventWaitHandle(false,EventResetMode.AutoReset,key+".Activate",out first)){
            if(!first){
                using(Process self=Process.GetCurrentProcess()){
                    foreach(Process p in Process.GetProcessesByName(self.ProcessName)){
                        using(p)try{if(p.Id!=self.Id&&p.SessionId==self.SessionId&&p.MainModule.FileName==self.MainModule.FileName)AllowSetForegroundWindow(p.Id);}catch{}
                    }
                }
                wake.Set();
                return 0;
            }
            try{
                using(var window=new StudioWindow(wake)) Application.Run(window);
            }catch(Exception e){
                Log(e.ToString());ExitCode=1;
                if(!Verify){
                    string msg="Studio could not open. Run Setup to check the installation and the Microsoft WebView2 runtime.\n\n"+e.Message;
                    if(File.Exists(Setup)){
                        if(MessageBox.Show(msg+"\n\nOpen Setup now?",AppTitle,MessageBoxButtons.YesNo,MessageBoxIcon.Warning)==DialogResult.Yes) StartFile(Setup,false);
                    }else MessageBox.Show(msg,AppTitle,MessageBoxButtons.OK,MessageBoxIcon.Warning);
                }
            }
        }
        return ExitCode;
    }
    internal static void StartFile(string path,bool minimize) {
        if(Verify)return;
        var psi=new ProcessStartInfo(path);
        psi.UseShellExecute=true;
        if(File.Exists(path))psi.WorkingDirectory=Path.GetDirectoryName(path);
        if(minimize)psi.WindowStyle=ProcessWindowStyle.Minimized;
        using(Process p=Process.Start(psi)){}
    }
    internal static bool FocusProcess(string path,bool activate) {
        if(String.IsNullOrEmpty(path)||!path.EndsWith(".exe",StringComparison.OrdinalIgnoreCase))return false;
        bool exists=false;
        int thisSession;
        using(Process self=Process.GetCurrentProcess())thisSession=self.SessionId;
        foreach(Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(path))){
            using(p)try{
                if(p.SessionId!=thisSession||!String.Equals(path,p.MainModule.FileName,StringComparison.OrdinalIgnoreCase))continue;
                exists=true;
                if(!activate||Verify)return true;
                var h=p.MainWindowHandle;
                if(h!=IntPtr.Zero){ShowWindowAsync(h,IsIconic(h)?9:5);SetForegroundWindow(h);return true;}
            }catch{}
        }
        return exists;
    }
}
internal sealed class Settings {
    internal int[] Ports = new[]{8000,8188};
    internal string Launcher="";
    internal string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),"ComfyUI");
    internal bool ExplicitLauncher;
    static string LocalPath(string value){
        string p=Environment.ExpandEnvironmentVariables(value.Trim().Trim('"'));
        if(p.Length<3||!Char.IsLetter(p[0])||p[1]!=':'||(p[2]!='\\'&&p[2]!='/'))throw new FormatException("Use a full Windows file path in studio.ini.");
        return Path.GetFullPath(p);
    }
    internal static Settings Read(){
        Settings c=new Settings();
        string ini=Path.Combine(Studio.Bin,"studio.ini");
        if(File.Exists(ini))foreach(string raw in File.ReadAllLines(ini,Encoding.UTF8)){
            string line=raw.Trim();
            if(line==""||line.StartsWith("#")||line.StartsWith(";")||line.StartsWith("["))continue;
            int sep=line.IndexOf('=');
            if(sep<1)continue;
            string name=line.Substring(0,sep).Trim().ToLowerInvariant(),value=line.Substring(sep+1).Trim();
            if(value.Length==0)continue;
            if(name=="launcher"){
                c.Launcher=LocalPath(value); c.ExplicitLauncher=true;
                string ext=Path.GetExtension(c.Launcher).ToLowerInvariant();
                if(ext!=".exe"&&ext!=".bat"&&ext!=".cmd")throw new FormatException("Select a ComfyUI .exe, .cmd or .bat in Setup.");
            }else if(name=="root")c.Root=LocalPath(value);
            else if(name=="port"){
                int n;
                if(!int.TryParse(value,out n)||n<1||n>65535)throw new FormatException("Set a valid local ComfyUI port in Setup.");
                c.Ports=new[]{n};
            }
        }
        if(!c.ExplicitLauncher) c.Launcher=DesktopLauncher();
        return c;
    }
    internal static string DesktopLauncher(){
        string[] roots={Path.Combine(Studio.Local,"Programs"),Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles)};
        string[] locations={@"ComfyUI\Comfy Desktop\Comfy Desktop.exe",@"Comfy Desktop\Comfy Desktop.exe",@"ComfyUI\ComfyUI.exe",@"ComfyUI\ComfyUI Desktop.exe"};
        foreach(string r in roots)foreach(string sub in locations){
            string exe=Path.Combine(r,sub);
            if(File.Exists(exe))return exe;
        }
        return "";
    }
}

internal enum Ready { Offline, Occupied, WithoutStudio, Available }
internal sealed class Probe:IDisposable {
    readonly HttpClient client=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false,UseCookies=false}){
        Timeout=TimeSpan.FromSeconds(2.8),MaxResponseContentBufferSize=512*1024
    };
    internal int Port;
    internal static string Address(int p){return "http://127.0.0.1:"+p;}
    // Never expand shell variables, accept network paths, or follow a junction to another location.
    internal static string LibraryPath(string directory){
        if(String.IsNullOrWhiteSpace(directory)||directory.Length<4)return null;
        string path=directory.Replace('/','\\').TrimEnd('\\');
        if(path.Length<4||!((path[0]>='A'&&path[0]<='Z')||(path[0]>='a'&&path[0]<='z'))||
           path[1]!=':'||path[2]!='\\'||!path.EndsWith(@"\H3_Studio",StringComparison.OrdinalIgnoreCase))return null;
        foreach(string part in path.Substring(3).Split('\\')){
            if(part.Length==0||part.EndsWith(".")||part.EndsWith(" ")||part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)return null;
        }
        try{
            path=Path.GetFullPath(path);
            var drive=new DriveInfo(path.Substring(0,3)).DriveType;
            if(drive!=DriveType.Fixed&&drive!=DriveType.Removable&&drive!=DriveType.Ram)return null;
            return path;
        }catch(ArgumentException){}catch(IOException){}catch(NotSupportedException){}catch(UnauthorizedAccessException){}
        return null;
    }
    internal static bool LibraryExists(string path){
        if(path==null||!String.Equals(path,LibraryPath(path),StringComparison.OrdinalIgnoreCase))return false;
        try{
            string current=path.Substring(0,3);
            foreach(string part in path.Substring(3).Split('\\')){
                current=Path.Combine(current,part);
                var flags=File.GetAttributes(current);
                if((flags&(FileAttributes.Directory|FileAttributes.ReparsePoint))!=FileAttributes.Directory)return false;
            }
            return true;
        }catch(IOException){}catch(UnauthorizedAccessException){}
        return false;
    }
    static string Argument(object[] argv,string key){
        if(argv!=null)for(int i=argv.Length-1;i>=0;i--){
            string arg=argv[i] as string;
            if(arg==key&&i+1<argv.Length)return argv[i+1] as string;
            if(arg!=null&&arg.StartsWith(key+"=",StringComparison.Ordinal))return arg.Substring(key.Length+1);
        }
        return null;
    }
    static string Under(string directory,string subfolder){
        if(String.IsNullOrEmpty(directory)||directory.Length<3)return null;
        return LibraryPath(directory.TrimEnd('\\','/')+"\\"+subfolder);
    }
    async Task<Dictionary<string,object>> LibraryInfo(string endpoint,CancellationToken token){
        try{
            using(var res=await client.GetAsync(Address(Port)+endpoint,token)){
                if(!res.IsSuccessStatusCode)return null;
                return new JavaScriptSerializer().DeserializeObject(await res.Content.ReadAsStringAsync()) as Dictionary<string,object>;
            }
        }catch(Exception){token.ThrowIfCancellationRequested();return null;}
    }
    internal async Task<string> LibraryFolder(string defaultRoot,CancellationToken token){
        object value;
        var info=await LibraryInfo("/api/generation-studio/library-folder",token);
        if(info!=null&&info.TryGetValue("directory",out value))return LibraryPath(value as string);
        // A backend started before the extension was updated may not yet expose the route.
        var stats=await LibraryInfo("/api/system_stats",token);
        var sys=stats!=null&&stats.TryGetValue("system",out value)?value as Dictionary<string,object>:null;
        var argv=sys!=null&&sys.TryGetValue("argv",out value)?value as object[]:null;
        return Under(Argument(argv,"--output-directory"),"H3_Studio")??
               Under(Argument(argv,"--base-directory"),@"output\H3_Studio")??
               Under(defaultRoot,@"output\H3_Studio");
    }
    async Task<Ready> Inspect(int p,CancellationToken token){
        Ready state=Ready.Offline;
        try{
            string prefix=Address(p);
            using(var stats=await client.GetAsync(prefix+"/api/system_stats",token)){
                state=Ready.Occupied;
                if(!stats.IsSuccessStatusCode)return state;
                string json=await stats.Content.ReadAsStringAsync();
                var doc=new JavaScriptSerializer().DeserializeObject(json) as Dictionary<string,object>;
                if(doc==null||!doc.ContainsKey("system")||!doc.ContainsKey("devices"))return state;
                var sys=doc["system"] as Dictionary<string,object>;
                if(sys==null||!sys.ContainsKey("comfyui_version"))return state;
                state=Ready.WithoutStudio;
            }
            using(var html=await client.GetAsync(prefix+Studio.Page+"?desktop=1",token)){
                if(!html.IsSuccessStatusCode||html.Content.Headers.ContentType==null||html.Content.Headers.ContentType.MediaType!="text/html")return state;
                string page=await html.Content.ReadAsStringAsync();
                if(page.Contains("studio.mjs")&&page.Contains("studio.css"))return Ready.Available;
            }
        }catch(Exception e){if(token.IsCancellationRequested)throw new OperationCanceledException(token);Studio.Log("Probe "+p+" · "+e.GetType().Name);}
        return state;
    }
    internal async Task<Ready> Check(int[] ports,CancellationToken token){
        Task<Ready>[] checks=Array.ConvertAll(ports,p=>Inspect(p,token));
        Ready best=Ready.Offline;
        for(int i=0;i<ports.Length;i++){
            Ready r=await checks[i];
            if(r>best){best=r;Port=ports[i];}
            if(best==Ready.Available)break;
        }
        return best;
    }
    public void Dispose(){client.Dispose();}
}

internal sealed class LoadingBar : Control {
    internal int Tick;
    internal LoadingBar(){DoubleBuffered=true;BackColor=Color.FromArgb(48,50,53);Height=4;TabStop=false;}
    protected override void OnPaint(PaintEventArgs e){
        base.OnPaint(e);
        int width=Math.Max(18,Width/3);
        double phase=(1-Math.Cos(Tick*Math.PI/40))/2;
        using(var accent=new SolidBrush(Color.FromArgb(208,250,101)))e.Graphics.FillRectangle(accent,(int)((Width-width)*phase),0,width,Height);
    }
}

internal sealed class StudioWindow : Form {
    readonly Color accent=Color.FromArgb(208,250,101);
    readonly Color dark=Color.FromArgb(16,17,19);
    readonly Panel splash=new Panel();
    readonly PictureBox logo=new PictureBox();
    readonly Label heading=new Label(), detail=new Label(), onDisk=new Label();
    readonly LoadingBar line=new LoadingBar();
    readonly Button retry=new Button(),setup=new Button(),guide=new Button(),download=new Button(),runtime=new Button(),showComfy=new Button();
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer{Interval=28};
    readonly CancellationTokenSource stop=new CancellationTokenSource();
    readonly Probe probe=new Probe();
    readonly EventWaitHandle wake;
    readonly ReadyWatch readyWatch;
    Settings config;
    WebView2 browser;
    ReadyPopup popup;
    CoreWebView2Environment engine;
    bool connecting,runtimeIssue,active;
    bool openingLibrary;
    bool fullscreen;
    Studio.Placement windowed;
    string lastLaunched="";
    DateTime lastLaunch=DateTime.MinValue;
    DateTime lastProbe=DateTime.MinValue;
    bool checking;
    int offlineCount;
    bool closing{get{return IsDisposed||Disposing||stop.IsCancellationRequested;}}
    internal StudioWindow(EventWaitHandle signal){
        wake=signal;
        Text=Studio.AppTitle;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor=dark;ForeColor=Color.White;Font=new Font("Segoe UI",10f);
        AutoScaleMode=AutoScaleMode.Dpi;
        AutoScaleDimensions=new SizeF(96,96);
        StartPosition=FormStartPosition.CenterScreen;
        var screen=Screen.FromPoint(Cursor.Position).WorkingArea;
        MinimumSize=new Size(Math.Min(780,screen.Width),Math.Min(570,screen.Height));
        Size=new Size(Math.Min(1510,(int)(screen.Width*.92)),Math.Min(980,(int)(screen.Height*.92)));
        if(screen.Width<1330||screen.Height<800)WindowState=FormWindowState.Maximized;
        ShowInTaskbar=!Studio.Verify;
        if(Studio.Verify){Opacity=0;ShowIcon=false;}
        splash.BackColor=dark;splash.Dock=DockStyle.Fill;
        Controls.Add(splash);
        string icon=Path.Combine(Studio.Bin,"Studio.ico");
        if(File.Exists(icon))using(var x=new Icon(icon,128,128))logo.Image=x.ToBitmap();
        else logo.Image=Icon.ToBitmap();
        logo.SizeMode=PictureBoxSizeMode.Zoom;
        ConfigureLabel(heading,22,FontStyle.Bold,Color.White);
        ConfigureLabel(detail,11,FontStyle.Regular,Color.FromArgb(191,195,202));
        ConfigureLabel(onDisk,9,FontStyle.Regular,Color.FromArgb(145,151,162));
        heading.Text=Studio.AppTitle;detail.Text="Connecting to your local ComfyUI…";
        onDisk.Text="Local image and video creation";
        ConfigureButton(setup,"Open Setup",true,OpenSetup);
        ConfigureButton(retry,"Try again",false,Connect);
        ConfigureButton(guide,"Installation guide",false,()=>OpenLink(Studio.Guide));
        ConfigureButton(download,"Get ComfyUI",false,()=>OpenLink(Studio.Download));
        ConfigureButton(runtime,"Get WebView2",false,()=>OpenLink(Studio.Runtime));
        ConfigureButton(showComfy,"Show ComfyUI",false,()=>{if(config!=null)Studio.FocusProcess(config.Launcher,true);});
        splash.Controls.AddRange(new Control[]{logo,heading,detail,onDisk,line,setup,retry,guide,download,runtime,showComfy});
        splash.SizeChanged+=delegate{LayoutSplash();};
        timer.Tick+=Tick;
        readyWatch=new ReadyWatch(BackgroundTick);
        Resize+=delegate{if(!closing)readyWatch.Background(MayThrottle);};
        VisibleChanged+=delegate{if(!closing)readyWatch.Background(MayThrottle);};
        Activated+=delegate{if(!closing)readyWatch.Background(InBackground);};
        Deactivate+=delegate{if(!closing)readyWatch.Background(true);};
        Shown+=delegate{timer.Start();LayoutSplash();Connect();};
        FormClosing+=delegate{timer.Stop();stop.Cancel();readyWatch.Dispose();ClearPopup();};
        FormClosed+=delegate{timer.Dispose();probe.Dispose();if(logo.Image!=null)logo.Image.Dispose();};
    }
    protected override void OnHandleCreated(EventArgs e){
        base.OnHandleCreated(e);
        StyleFrame();
    }
    void FrameAttribute(int attribute,int value){
        // Windows ignores unsupported DWM attributes on earlier releases.
        Studio.DwmSetWindowAttribute(Handle,attribute,ref value,sizeof(int));
    }
    void StyleFrame(){
        if(!IsHandleCreated||SystemInformation.HighContrast)return;
        int color=ColorTranslator.ToWin32(dark);
        FrameAttribute(20,1); // Immersive dark mode.
        FrameAttribute(33,fullscreen?1:2); // Square fullscreen, rounded window.
        FrameAttribute(34,fullscreen?-2:color); // Border.
        FrameAttribute(35,color); // Caption.
        FrameAttribute(36,ColorTranslator.ToWin32(Color.FromArgb(241,243,246)));
    }
    void SetFullscreen(bool enabled){
        if(enabled==fullscreen||WindowState==FormWindowState.Minimized)return;
        if(enabled){
            windowed.length=Marshal.SizeOf(typeof(Studio.Placement));
            if(!Studio.GetWindowPlacement(Handle,ref windowed))return;
            var display=Screen.FromHandle(Handle);
            WindowState=FormWindowState.Normal;
            FormBorderStyle=FormBorderStyle.None;
            Bounds=display.Bounds;
        }else{
            FormBorderStyle=FormBorderStyle.Sizable;
            Studio.SetWindowPlacement(Handle,ref windowed);
        }
        fullscreen=enabled;
        StyleFrame();
    }
    async void FullscreenMessage(WebView2 view,bool toggle){
        if(closing||view!=browser)return;
        try{
            var core=view.CoreWebView2;
            if(!LocalUrl(core.Source,true))return;
            if(toggle&&!Studio.Verify){
                SetFullscreen(!fullscreen);
                view.Focus();
            }
            await core.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('studio-fullscreen',{detail:"+(fullscreen?"true":"false")+"}))");
        }catch(InvalidOperationException){}catch(COMException){}
    }
    void ConfigureLabel(Label l,float size,FontStyle type,Color color){
        l.TextAlign=ContentAlignment.MiddleCenter;l.Font=new Font("Segoe UI",size,type);l.ForeColor=color;l.UseMnemonic=false;
    }
    void ConfigureButton(Button b,string text,bool primary,Action click){
        b.Text=text;b.FlatStyle=FlatStyle.Flat;b.FlatAppearance.BorderSize=0;b.UseVisualStyleBackColor=false;
        b.BackColor=primary?accent:Color.FromArgb(38,41,46);
        b.ForeColor=primary?dark:Color.White;b.Font=new Font("Segoe UI",10f,FontStyle.Bold);
        b.FlatAppearance.MouseOverBackColor=primary?Color.FromArgb(221,255,144):Color.FromArgb(53,57,63);
        b.Click+=delegate{click();};b.Visible=false;b.Cursor=Cursors.Hand;
    }
    void LayoutSplash(){
        if(closing)return;
        int w=splash.ClientSize.Width,h=splash.ClientSize.Height;
        float scale=DeviceDpi/96f;
        Func<int,int> z=x=>(int)Math.Round(x*scale);
        int top=Math.Max(z(10),h/2-z(line.Visible?126:192));
        int block=Math.Min(w-z(22),z(630)),mid=w/2;
        logo.SetBounds(mid-z(33),top,z(66),z(66));
        heading.SetBounds(z(4),top+z(76),w-z(8),z(53));
        detail.SetBounds(mid-block/2,top+z(129),block,z(line.Visible?46:85));
        onDisk.SetBounds(mid-block/2,top+z(204),block,z(36));
        line.SetBounds(mid-z(120),top+z(190),z(240),z(4));
        int buttonWidth=Math.Min(z(180),(w-z(50))/2);
        setup.SetBounds(mid-buttonWidth-z(6),top+z(226),buttonWidth,z(43));
        retry.SetBounds(mid+z(6),top+z(226),buttonWidth,z(43));
        guide.SetBounds(mid-buttonWidth-z(6),top+z(284),buttonWidth,z(40));
        download.SetBounds(mid+z(6),top+z(284),buttonWidth,z(40));
        runtime.SetBounds(mid-buttonWidth/2,top+z(284),buttonWidth,z(40));
        showComfy.SetBounds(mid-buttonWidth/2,top+z(244),buttonWidth,z(42));
    }
    void Loading(string status){
        heading.Text=Studio.AppTitle;detail.Text=status;
        splash.Show();splash.BringToFront();
        line.Visible=onDisk.Visible=true;
        setup.Visible=retry.Visible=guide.Visible=download.Visible=runtime.Visible=showComfy.Visible=false;
        LayoutSplash();
    }
    void Help(string title,string message,bool needRuntime=false){
        if(closing)return;
        readyWatch.Track(false);
        ClearPopup();
        SetFullscreen(false);
        Studio.Log(title+" · "+message);
        connecting=false;active=false;runtimeIssue=needRuntime;
        if(Studio.Verify){Studio.ExitCode=2;BeginInvoke(new Action(Close));return;}
        if(browser!=null)browser.Hide();
        splash.Show();splash.BringToFront();
        heading.Text=title;detail.Text=message;
        line.Visible=onDisk.Visible=showComfy.Visible=false;
        setup.Visible=retry.Visible=true;
        guide.Visible=download.Visible=!needRuntime;runtime.Visible=needRuntime;
        setup.Text=File.Exists(Studio.Setup)?"Open Setup":"Installation help";
        LayoutSplash();retry.Focus();
    }
    void OpenLink(string target){
        try{Studio.StartFile(target,false);}catch(Exception e){MessageBox.Show(this,e.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
    }
    async void LibraryMessage(WebView2 view,bool open){
        if(closing||view!=browser)return;
        try{
            var core=view.CoreWebView2;
            if(!LocalUrl(core.Source,true))return;
            if(!open){
                await core.ExecuteScriptAsync("window.dispatchEvent(new Event('studio-library-supported'))");
                return;
            }
            if(Studio.Verify||openingLibrary)return;
            openingLibrary=true;
            try{
                string folder=await probe.LibraryFolder(config.Root,stop.Token);
                if(closing||view!=browser||!LocalUrl(core.Source,true))return;
                if(Probe.LibraryExists(folder)){OpenLink(folder);return;}
                string message=folder==null?"Studio can open a local H3_Studio folder only. Check your ComfyUI output directory.":
                    "Studio couldn't find an accessible local library here.\n\n"+folder+"\n\nGenerate your first image or video to create the folder. If you already have results, check the ComfyUI output directory.";
                MessageBox.Show(this,message,Text,MessageBoxButtons.OK,MessageBoxIcon.Information);
            }finally{openingLibrary=false;}
        }catch(OperationCanceledException){}catch(InvalidOperationException){}catch(COMException){}
    }
    void OpenSetup(){
        if(!File.Exists(Studio.Setup)){OpenLink(runtimeIssue?Studio.Runtime:Studio.Guide);return;}
        if(!Studio.FocusProcess(Studio.Setup,true))OpenLink(Studio.Setup);
    }
    void ActivateHere(){
        if(Studio.Verify||closing)return;
        if(WindowState==FormWindowState.Minimized)Studio.ShowWindow(Handle,9); // SW_RESTORE preserves maximized state.
        Show();Activate();Studio.SetForegroundWindow(Handle);
    }
    void ClearPopup(){
        if(popup==null)return;
        var old=popup;
        popup=null;
        old.Close();
    }
    bool InBackground{get{return WindowState==FormWindowState.Minimized||!Visible;}}
    // WebView can throttle job timers when other windows cover this one.
    // Use the existing watch only while jobs are pending, without polling Z order.
    bool MayThrottle{get{return InBackground||Form.ActiveForm!=this;}}
    async Task BackgroundTick(){
        if(closing||!active||browser==null||!MayThrottle)return;
        try{
            var core=browser.CoreWebView2;
            if(core!=null&&LocalUrl(core.Source,true))
                await core.ExecuteScriptAsync("window.dispatchEvent(new Event('studio-background-tick'))");
        }catch(OperationCanceledException){}catch(InvalidOperationException){}catch(COMException){}
    }
    async void ReadyEvent(WebView2 view,string token,bool chatShown=false){
        if(closing||view!=browser||Studio.Verify)return;
        try{
            var core=view.CoreWebView2;
            if(!LocalUrl(core.Source,true))return;
            if(token==null){
                await core.ExecuteScriptAsync("window.dispatchEvent(new Event('studio-ready-extended'));window.dispatchEvent(new Event('studio-ready-supported'))");
                return;
            }
            string id=new JavaScriptSerializer().Serialize(token);
            if(chatShown){
                await core.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('studio-chat-alert',{detail:"+id+"}))");
                return;
            }
            ActivateHere();
            view.Focus();
            if(view!=browser||closing||!LocalUrl(core.Source,true))return;
            await core.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('studio-ready-click',{detail:"+id+"}))");
        }catch(InvalidOperationException){}catch(COMException){}
    }
    void ReadyMessage(WebView2 view,string action){
        if(closing||Studio.Verify||view!=browser)return;
        if(action=="studio:ready-support"){ReadyEvent(view,null);return;}
        if(action=="studio:clear-ready"){ClearPopup();return;}
        bool background=InBackground;
        if(!background&&action.EndsWith(":chat:",StringComparison.Ordinal)){
            var ownNotice=popup!=null&&popup.IsHandleCreated?popup.Handle:IntPtr.Zero;
            if(!StudioVisibility.Covered(Handle,view.RectangleToScreen(view.ClientRectangle),ownNotice))return;
            background=true;
        }
        // A minimized HWND can be off the virtual desktop. Use the active display instead.
        var anchor=background?Studio.GetForegroundWindow():Handle;
        var screen=anchor==IntPtr.Zero?Screen.FromPoint(Cursor.Position):Screen.FromHandle(anchor);
        int dpi=background&&anchor!=IntPtr.Zero?Studio.GetDpiForWindow(anchor):DeviceDpi;
        var next=ReadyPopup.Parse(action,screen.WorkingArea,dpi>0?dpi:DeviceDpi,background);
        if(next==null)return;
        ClearPopup();
        popup=next;
        next.FormClosed+=delegate{if(popup==next)popup=null;};
        next.OpenResult+=token=>ReadyEvent(view,token);
        next.ChatShown+=token=>{
            if(popup==next&&next.Visible)ReadyEvent(view,token,true);
        };
        next.Show();
    }
    async void Connect(){
        if(connecting||closing)return;
        readyWatch.Track(false);
        ClearPopup();
        connecting=true;active=false;runtimeIssue=false;offlineCount=0;
        var token=stop.Token;
        try{
            Loading("Checking components…");
            if(browser!=null){Controls.Remove(browser);browser.Dispose();browser=null;}
            config=Settings.Read();
            bool ok=false;
            try{ok=!String.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString());}catch(Exception e){Studio.Log(e.Message);}
            if(!ok){
                Help("Microsoft WebView2 is required","Install the Microsoft Edge WebView2 Runtime and return here to try again.",true);
                if(!Studio.Verify&&MessageBox.Show(this,"Studio needs the Microsoft Edge WebView2 Runtime. Open the installation guide now?",Text,MessageBoxButtons.YesNo,MessageBoxIcon.Information)==DialogResult.Yes)OpenSetup();
                return;
            }
            Loading("Looking for ComfyUI on this computer…");
            var watch=Stopwatch.StartNew();
            bool requested=false;
            while(!closing){
                var result=await probe.Check(config.Ports,token);
                if(closing)return;
                if(result==Ready.Available)break;
                if(result==Ready.WithoutStudio){
                    Help("Studio needs its ComfyUI extension","Use Setup to install the Studio extension in your active ComfyUI folder. Save your work, restart the ComfyUI backend, then choose Try again.");
                    return;
                }
                if(Studio.Verify){Help("Offline","ComfyUI was not detected during verification.");return;}
                if(result==Ready.Occupied&&config.Ports.Length==1){
                    Help("Check the selected port","Another application is using the configured port. Use Setup to choose the port for your running ComfyUI.");return;
                }
                if(!requested){
                    if(!File.Exists(config.Launcher)){
                        Help("Connect ComfyUI",config.ExplicitLauncher?"The selected ComfyUI launcher is missing. Select your current installation in Setup or start ComfyUI manually, then choose Try again.":"Install ComfyUI or open Setup to point Studio at an existing installation. Start the ComfyUI backend once, then choose Try again.");return;
                    }
                    if(!Studio.FocusProcess(config.Launcher,false)&&!(String.Equals(lastLaunched,config.Launcher,StringComparison.OrdinalIgnoreCase)&&DateTime.UtcNow-lastLaunch<TimeSpan.FromMinutes(3))){
                        Loading("Starting ComfyUI…");
                        Studio.StartFile(config.Launcher,true);lastLaunched=config.Launcher;lastLaunch=DateTime.UtcNow;
                    }
                    requested=true;
                }
                if(watch.Elapsed.TotalSeconds>=150){
                    Help("Waiting for ComfyUI","Start your local build in Comfy Desktop. Right-click it in Builds and enable Auto start. For a custom launcher, check its log and port. Then choose Try again.");return;
                }
                detail.Text=watch.Elapsed.TotalSeconds<12?"Starting your local ComfyUI…":config.ExplicitLauncher?"Check the launcher for missing packages or first-run steps.":"In Comfy Desktop, finish setup, then open Builds. Right-click the local build, enable Auto start and choose Start.";
                showComfy.Visible=watch.Elapsed.TotalSeconds>5 && config.Launcher.EndsWith(".exe",StringComparison.OrdinalIgnoreCase);
                onDisk.Text="Connecting automatically  ·  "+(int)watch.Elapsed.TotalSeconds+" s";
                await Task.Delay(1300,token);
            }
            if(closing)return;
            Loading("Opening your workspace…");onDisk.Text="Local image and video creation";
            await StartView();
        }catch(OperationCanceledException){if(!closing)Help("Connection interrupted","Make sure ComfyUI is running and choose Try again.");}
        catch(FormatException e){Help("Check your settings",e.Message);}
        catch(Exception e){Studio.Log(e.ToString());Help("Studio could not start","Open Setup to check ComfyUI and WebView2. "+e.Message);}
    }
    bool LocalUrl(string raw,bool pageOnly){
        Uri u;
        return Uri.TryCreate(raw,UriKind.Absolute,out u)&&u.Scheme=="http"&&u.Host=="127.0.0.1"&&u.Port==probe.Port&&
            String.IsNullOrEmpty(u.UserInfo)&&(!pageOnly||u.AbsolutePath==Studio.Page);
    }
    void HostAction(string action){
        if(closing||Studio.Verify)return;
        switch(action){
            case "studio:setup":OpenSetup();return;
            case "studio:guide":OpenLink(Studio.Guide);return;
            case "studio:tailscale-download":OpenLink("https://tailscale.com/download");return;
            case "studio:tailscale-android":OpenLink("https://play.google.com/store/apps/details?id=com.tailscale.ipn");return;
            case "studio:tailscale-ios":OpenLink("https://apps.apple.com/app/tailscale/id1470499037");return;
            case "studio:download":OpenLink(Studio.Download);return;
            case "studio:webview2":OpenLink(Studio.Runtime);return;
            case "studio:models":
                try{
                    string folder=Path.Combine(Settings.Read().Root,"models");
                    if(Directory.Exists(folder)){OpenLink(folder);return;}
                }catch{}
                if(MessageBox.Show(this,"Choose your ComfyUI folder in Setup to open its models. Open Setup now?",Text,MessageBoxButtons.YesNo,MessageBoxIcon.Information)==DialogResult.Yes)OpenSetup();
                return;
            case "studio:open-comfy":
                if(Studio.FocusProcess(config.Launcher,true))return;
                if(!config.ExplicitLauncher&&File.Exists(config.Launcher)){OpenLink(config.Launcher);return;}
                if(config.ExplicitLauncher&&config.Launcher.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)&&
                   String.Equals(config.Launcher,Settings.DesktopLauncher(),StringComparison.OrdinalIgnoreCase)&&File.Exists(config.Launcher)){
                    OpenLink(config.Launcher);return;
                }
                MessageBox.Show(this,"The local server is running. Use its existing ComfyUI window for the workflow editor. Studio will leave the running server alone.",Text,MessageBoxButtons.OK,MessageBoxIcon.Information);
                return;
        }
    }
    async Task StartView(){
        string data=Studio.Verify?Path.Combine(Studio.Proof,"WebView2Data"):Path.Combine(Studio.Local,@"GenerationStudio\bin\WebView2Data");
        Directory.CreateDirectory(data);
        if(engine==null)engine=await CoreWebView2Environment.CreateAsync(null,data);
        if(closing)return;
        var view=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=dark};
        browser=view;Controls.Add(view);splash.BringToFront();
        await view.EnsureCoreWebView2Async(engine);
        if(closing||browser!=view)return;
        var core=view.CoreWebView2;
        var options=core.Settings;
        options.AreHostObjectsAllowed=false;
        options.IsWebMessageEnabled=true;
        options.IsStatusBarEnabled=false;
        options.AreDevToolsEnabled=false;
        options.AreBrowserAcceleratorKeysEnabled=false;
        options.IsBuiltInErrorPageEnabled=false;
        options.IsGeneralAutofillEnabled=false;
        options.IsPasswordAutosaveEnabled=false;
        options.IsSwipeNavigationEnabled=false;
        view.AllowExternalDrop=true;
        core.NavigationStarting+=(sender,e)=>{
            if(!LocalUrl(e.Uri,true))e.Cancel=true;
            else if(view==browser){readyWatch.Track(false);ClearPopup();}
        };
        core.FrameNavigationStarting+=(sender,e)=>e.Cancel=true;
        core.NewWindowRequested+=(sender,e)=>e.Handled=true;
        core.LaunchingExternalUriScheme+=(sender,e)=>e.Cancel=true;
        core.PermissionRequested+=(sender,e)=>e.State=CoreWebView2PermissionState.Deny;
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested+=(sender,e)=>{
            var raw=e.Request.Uri;
            if(LocalUrl(raw,false)){
                var path=new Uri(raw).AbsolutePath;
                if(path.StartsWith("/extensions/local_generation_studio/",StringComparison.Ordinal)&&
                   (path.EndsWith(".html")||path.EndsWith(".mjs")||path.EndsWith(".js")||path.EndsWith(".css"))){
                    e.Request.Headers.SetHeader("Cache-Control","no-cache");
                    e.Request.Headers.SetHeader("Pragma","no-cache");
                }
                return;
            }
            if(raw.StartsWith("blob:"+Probe.Address(probe.Port)+"/",StringComparison.Ordinal)||raw.StartsWith("data:",StringComparison.OrdinalIgnoreCase)||raw==("ws://127.0.0.1:"+probe.Port+"/ws")||raw.StartsWith("ws://127.0.0.1:"+probe.Port+"/ws?",StringComparison.Ordinal))return;
            e.Response=engine.CreateWebResourceResponse(Stream.Null,403,"Blocked",String.Empty);
        };
        core.DownloadStarting+=(sender,e)=>{
            Uri uri;
            if(!LocalUrl(e.DownloadOperation.Uri,false)||!Uri.TryCreate(e.DownloadOperation.Uri,UriKind.Absolute,out uri)||uri.AbsolutePath!="/api/view")e.Cancel=true;
        };
        core.WebMessageReceived+=(sender,e)=>{
            if(closing||browser!=view||!LocalUrl(e.Source,true)||!LocalUrl(core.Source,true))return;
            string action;
            try{action=e.TryGetWebMessageAsString();}catch{return;}
            if(action=="studio:watch-ready"||action=="studio:unwatch-ready"){
                readyWatch.Background(MayThrottle);
                readyWatch.Track(!Studio.Verify&&action=="studio:watch-ready");
                return;
            }
            if(action=="studio:library-support"||action=="studio:open-library"){
                BeginInvoke(new Action(()=>LibraryMessage(view,action=="studio:open-library")));
                return;
            }
            if(action=="studio:fullscreen"||action=="studio:fullscreen-state"){
                BeginInvoke(new Action(()=>FullscreenMessage(view,action=="studio:fullscreen")));
                return;
            }
            // Process preview and privacy messages in order, without queuing stale thumbnails.
            if(action=="studio:ready-support"||action=="studio:clear-ready"||
               action!=null&&action.StartsWith("studio:ready:",StringComparison.Ordinal)){
                ReadyMessage(view,action);
                return;
            }
            if(!closing)BeginInvoke(new Action(()=>HostAction(action)));
        };
        core.ProcessFailed+=(sender,e)=>{
            if(closing||view!=browser)return;
            if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited||e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited){
                engine=null;Help("Studio needs to reconnect","Click Try again to reopen Studio. ComfyUI can continue processing its queue.");
            }
        };
        core.NavigationCompleted+=async (sender,e)=>{
            if(closing||view!=browser)return;
            if(!e.IsSuccess){
                if(e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)Help("Connection interrupted","Check that ComfyUI is running and try again.");
                return;
            }
            if(!LocalUrl(core.Source,true))return;
            try{
                bool ready=false;
                for(int i=0;i<110&&!closing&&view==browser;i++){
                    string check=await core.ExecuteScriptAsync("Boolean(document.documentElement.dataset.studioReady==='true' || (document.getElementById('generate') && document.querySelector('[data-kind]') && document.querySelector('#model option, [data-mode], #modelName:not(:empty)')))");
                    if(check=="true"){ready=true;break;}
                    await Task.Delay(200,stop.Token);
                }
                if(closing||view!=browser)return;
                if(!ready){Help("Studio needs an update","Open Setup to check the installed Studio extension, then try again.");return;}
                splash.Hide();view.BringToFront();view.Focus();connecting=false;active=true;
                if(Studio.Verify){
                    Studio.Log("APP_READY "+probe.Port+" "+await core.ExecuteScriptAsync("JSON.stringify({page:location.pathname,desktop:location.search,bridge:!!window.chrome.webview,privacy:!!document.getElementById('privacy'),models:document.querySelectorAll('#model option').length,modeButtons:document.querySelectorAll('[data-mode]').length})"));
                    Studio.ExitCode=0;BeginInvoke(new Action(Close));
                }else if(lastLaunch>DateTime.UtcNow.AddMinutes(-3))ActivateHere();
            }catch(Exception ex){if(!closing&&view==browser)Help("Studio needs to reconnect",ex.Message);}
        };
        core.Navigate(Probe.Address(probe.Port)+Studio.Page+"?desktop=1&v="+Guid.NewGuid().ToString("N"));
    }
    async void Tick(object sender,EventArgs e){
        if(closing)return;
        if(wake.WaitOne(0)){ActivateHere();if(!active&&!connecting)Connect();}
        if(splash.Visible&&line.Visible){line.Tick++;line.Invalidate();}
        if(!active||connecting||checking||DateTime.UtcNow-lastProbe<TimeSpan.FromSeconds(12))return;
        checking=true;lastProbe=DateTime.UtcNow;
        try{
            var status=await probe.Check(new[]{probe.Port},stop.Token);
            if(closing||!active)return;
            if(status==Ready.Available){offlineCount=0;return;}
            if(Studio.Verify)return;
            // Leave the draft and its local media intact if the server disappears.
            if(++offlineCount==3&&browser!=null){
                Text=Studio.AppTitle+"  ·  ComfyUI offline";
                if(!Studio.Verify&&MessageBox.Show(this,"ComfyUI stopped responding. Reconnect now? Your draft will stay open. Studio will leave any running ComfyUI process alone.",Studio.AppTitle,MessageBoxButtons.YesNo,MessageBoxIcon.Information)==DialogResult.Yes){
                    if(File.Exists(config.Launcher)&&!Studio.FocusProcess(config.Launcher,false)&&DateTime.UtcNow-lastLaunch>TimeSpan.FromMinutes(3)){
                        Studio.StartFile(config.Launcher,true);lastLaunch=DateTime.UtcNow;lastLaunched=config.Launcher;
                    }
                }
            }
        }catch(Exception ex){if(!closing)Studio.Log(ex.Message);}
        finally{checking=false;if(!closing&&offlineCount==0)Text=Studio.AppTitle;}
    }
}
