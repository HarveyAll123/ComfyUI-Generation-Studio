using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Generation Studio Setup")]
[assembly: AssemblyDescription("Install or repair Generation Studio for ComfyUI")]
[assembly: AssemblyProduct("Generation Studio")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace LocalStudioSetup {
    internal sealed class Wizard:Form {
        const string Download="https://www.comfy.org/download";
        const string Guide="https://docs.comfy.org/installation/system_requirements";
        const string WebView="https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download";
        const string Dotnet="https://dotnet.microsoft.com/en-us/download/dotnet-framework/net481";
        static readonly Color Shade=Color.FromArgb(18,19,22),Surface=Color.FromArgb(32,34,38),
            Fg=Color.FromArgb(248,248,250),Sub=Color.FromArgb(181,184,192),Accent=Color.FromArgb(208,250,101),Warn=Color.FromArgb(255,193,143);
        readonly Installer app;
        readonly ToolTip tips=new ToolTip();
        readonly Panel page=new Panel(),hostPage=new Panel(),pathPage=new Panel(),donePage=new Panel();
        Label subtitle,counter,gpu,systems,status,connection,done;
        Button next,back,check;
        TextBox root,launcher,port;
        string device="Detecting hardware…";
        bool ready;
        int step;

        static Control Place(Control box,Control c,int x,int y,int w,int h) {
            c.Bounds=new Rectangle(x,y,w,h);
            box.Controls.Add(c);return c;
        }
        static Font Face(float size,bool bold) {return new Font("Segoe UI",size,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel);}
        static Label TextLine(Control box,string text,int x,int y,int w,int h,int px,bool bold,Color color) {
            var c=new Label{Text=text,Font=Face(px,bold),ForeColor=color,UseMnemonic=false,AutoEllipsis=true,TextAlign=ContentAlignment.MiddleLeft};
            return (Label)Place(box,c,x,y,w,h);
        }
        static Button ActionButton(Control box,string text,int x,int y,int w,int h,Action action,bool main) {
            var b=new Button{Text=text,FlatStyle=FlatStyle.Flat,UseVisualStyleBackColor=false,BackColor=main?Accent:Surface,ForeColor=main?Shade:Fg,
                Cursor=Cursors.Hand,Font=Face(14,true)};
            b.FlatAppearance.BorderSize=0;
            b.FlatAppearance.MouseOverBackColor=main?Color.FromArgb(225,255,147):Color.FromArgb(47,51,55);
            b.Click+=delegate{action();};return (Button)Place(box,b,x,y,w,h);
        }
        void Open(string file,string args="") {
            try {
                var p=new ProcessStartInfo(file,args){UseShellExecute=true};
                if(File.Exists(file))p.WorkingDirectory=Path.GetDirectoryName(file);
                Process.Start(p);
            } catch(Exception ex){MessageBox.Show(this,ex.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Information);}
        }
        void Link(Control box,string caption,string url,int x,int y,int w) {
            var b=new LinkLabel{Text=caption,Font=Face(13,true),LinkColor=Accent,VisitedLinkColor=Accent,
                ActiveLinkColor=Fg,LinkBehavior=LinkBehavior.HoverUnderline,TextAlign=ContentAlignment.MiddleLeft};
            b.LinkClicked+=delegate{Open(url);};Place(box,b,x,y,w,26);
        }
        static TextBox Edit(Control box,string hint,int x,int y,int w) {
            var b=new TextBox{AccessibleName=hint,Font=Face(15,false),ForeColor=Fg,BackColor=Color.FromArgb(40,42,47),BorderStyle=BorderStyle.FixedSingle};
            return (TextBox)Place(box,b,x,y,w,32);
        }
        internal Wizard(Installer installer) {
            app=installer;
            SuspendLayout();
            AutoScaleDimensions=new SizeF(96,96);
            AutoScaleMode=AutoScaleMode.Dpi;
            StartPosition=FormStartPosition.CenterScreen;Text="Generation Studio Setup";
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);ShowInTaskbar=true;
            Font=Face(14,false);BackColor=Shade;ForeColor=Fg;AutoScroll=true;
            FormBorderStyle=FormBorderStyle.FixedSingle;MaximizeBox=false;ClientSize=new Size(750,580);
            Place(this,page,0,0,746,576);
            var icon=new PictureBox{Image=Icon.ToBitmap(),SizeMode=PictureBoxSizeMode.Zoom};
            Place(page,icon,30,22,40,40);
            TextLine(page,"Generation Studio",81,19,360,42,25,true,Fg);
            counter=TextLine(page,"",532,24,184,32,13,true,Accent);counter.TextAlign=ContentAlignment.MiddleRight;
            Place(page,new Panel{BackColor=Surface},0,80,750,1);
            subtitle=TextLine(page,"",29,94,680,44,22,true,Fg);
            foreach(var box in new[]{hostPage,pathPage,donePage})Place(page,box,32,143,684,326);
            BuildHost();BuildPaths();BuildDone();
            status=TextLine(page,"",29,471,687,44,13,false,Warn);
            back=ActionButton(page,"Back",31,522,104,39,Back,false);
            check=ActionButton(page,"Recheck",428,522,113,39,Recheck,false);
            next=ActionButton(page,"Continue",551,522,165,39,Next,true);
            AcceptButton=next;CancelButton=back;
            ShowPage(0);
            ResumeLayout(true);
            Shown+=async delegate{
                var area=Screen.FromControl(this).WorkingArea;
                if(Width>area.Width||Height>area.Height) {
                    Size=new Size(Math.Min(Width+24,area.Width),Math.Min(Height,area.Height));
                    Location=new Point(area.Left+(area.Width-Width)/2,area.Top+(area.Height-Height)/2);
                }
                var name=await Task.Run(()=>Host.Hardware());
                if(!IsDisposed){device=name;gpu.Text=device;tips.SetToolTip(gpu,device);}
            };
        }
        void BuildHost() {
            var card=(Panel)Place(hostPage,new Panel{BackColor=Surface},0,0,684,89);
            TextLine(card,"Windows  ·  "+app.Arch+"  ·  "+Environment.ProcessorCount+" logical processors",14,8,646,22,14,true,Fg);
            gpu=TextLine(card,device,14,33,646,20,13,false,Sub);
            systems=TextLine(card,"",14,55,646,24,13,false,Sub);
            TextLine(hostPage,"1    Set up ComfyUI",0,101,648,24,15,true,Fg);
            string help=app.Arch=="arm64"?"Windows 11 on ARM requires a compatible ComfyUI installation. On Snapdragon, use a working CPU launcher. No NPU acceleration is assumed.":
                "Use Comfy Desktop with a supported NVIDIA or AMD GPU. For Intel graphics, use the Intel portable package. Run ComfyUI once to create its folders.";
            TextLine(hostPage,help,0,126,680,43,14,false,Sub);
            Link(hostPage,"Get Comfy Desktop",Download,0,168,155);
            Link(hostPage,"Portable setup and hardware guide",Guide,169,168,286);
            TextLine(hostPage,"2    Check Windows components",0,207,660,25,15,true,Fg);
            TextLine(hostPage,"Install missing components from Microsoft, then choose Recheck. This wizard only copies local files for your Windows account.",0,233,680,44,14,false,Sub);
            Link(hostPage,"WebView2 Evergreen",WebView,0,277,158);
            Link(hostPage,".NET Framework 4.8.1",Dotnet,169,277,194);
        }
        void BuildPaths() {
            var config=app.ReadSettings();
            TextLine(pathPage,"ComfyUI folder",0,0,500,22,15,true,Fg);
            root=Edit(pathPage,"ComfyUI folder",0,31,564);
            root.Text=config.ContainsKey("Root")?config["Root"]:Host.DetectRoot();
            ActionButton(pathPage,"Browse…",576,24,108,36,delegate{
                using(var picker=new FolderBrowserDialog{ShowNewFolderButton=false,Description="Select the folder with models and custom_nodes."}) {
                    if(Directory.Exists(root.Text))picker.SelectedPath=root.Text;
                    if(picker.ShowDialog(this)==DialogResult.OK){root.Text=Host.NormalizeRoot(picker.SelectedPath);Recheck();}
                }
            },false);
            TextLine(pathPage,"Select the folder containing models and custom_nodes, or a portable package folder.",0,61,684,25,13,false,Sub);
            TextLine(pathPage,"Custom launcher  ·  optional",0,94,480,22,15,true,Fg);
            launcher=Edit(pathPage,"Custom launcher",0,124,564);launcher.Text=config.ContainsKey("Launcher")?config["Launcher"]:"";
            ActionButton(pathPage,"Browse…",576,117,108,36,delegate{
                using(var picker=new OpenFileDialog{Title="Choose your trusted ComfyUI launcher",Filter="Launchers (*.exe, *.bat, *.cmd)|*.exe;*.cmd;*.bat",CheckFileExists=true,Multiselect=false}) {
                    if(Directory.Exists(root.Text))picker.InitialDirectory=root.Text;
                    if(picker.ShowDialog(this)==DialogResult.OK){launcher.Text=picker.FileName;Recheck();}
                }
            },false);
            TextLine(pathPage,"Leave blank for Comfy Desktop. For portable installs choose a trusted launch script.",0,155,684,25,13,false,Sub);
            TextLine(pathPage,"Port",0,194,64,24,15,true,Fg);port=Edit(pathPage,"Optional port",66,195,76);
            port.MaxLength=5;port.Text=config.ContainsKey("Port")?config["Port"]:"";
            TextLine(pathPage,"Leave blank to check 8000 and 8188 automatically.",154,191,510,32,13,false,Sub);
            var target=(Panel)Place(pathPage,new Panel{BackColor=Surface},0,236,684,86);
            connection=TextLine(target,"",12,5,657,29,13,true,Fg);
            var location=TextLine(target,app.Bin,12,32,657,22,13,false,Sub);tips.SetToolTip(location,app.Bin);
            TextLine(target,"Adds Studio to your desktop, Start menu and the chosen ComfyUI installation.",12,55,657,24,13,false,Sub);
            foreach(var input in new[]{root,launcher,port}) input.TextChanged+=delegate{if(step==1)Recheck();};
        }
        void BuildDone() {
            done=TextLine(donePage,"",0,0,684,92,15,false,Fg);
            var notice=(Panel)Place(donePage,new Panel{BackColor=Surface},0,106,684,92);
            TextLine(notice,"Before opening Studio",13,7,654,26,15,true,Accent);
            TextLine(notice,"If ComfyUI or Studio is already open, save your work, let any jobs finish and restart both apps to load the new extension and settings.",13,32,654,53,14,false,Fg);
            TextLine(donePage,"You can reopen SetupStudio.exe in the app folder to change your ComfyUI path, repair the extension or restore the shortcuts.",0,205,684,52,14,false,Sub);
            ActionButton(donePage,"Open app folder",0,273,168,38,()=>Open(app.Bin),false);
            ActionButton(donePage,"Open backup folder",179,273,181,38,()=>Open(app.Backup),false).Name="backups";
        }
        void ShowPage(int i) {
            step=i;counter.Text=i==2?"SETUP COMPLETE":"STEP  "+(i+1)+"  /  2";
            subtitle.Text=i==0?"Check your computer":i==1?"Connect to ComfyUI":"Studio is ready";
            hostPage.Visible=i==0;pathPage.Visible=i==1;donePage.Visible=i==2;
            back.Text=i==0?"Cancel":i==1?"Back":"Close";
            check.Visible=i!=2;
            next.Text=i==0?"Continue":i==1?(app.Repair?"Save & repair":"Install Studio"):"Open Studio";
            Recheck();
        }
        void Back(){if(step==1)ShowPage(0);else Close();}
        void Recheck() {
            if(step==2){status.Text="";next.Enabled=true;return;}
            var problems=new List<string>();
            bool arm=app.Arch=="arm64",web=Host.HasWebView(),net=Host.HasFramework(app.Arch);
            string dotnet=arm?".NET 4.8.1":".NET 4.8";
            systems.Text="WebView2  "+(web?"available":"missing")+"     ·     "+dotnet+"  "+(net?"available":"missing");
            systems.ForeColor=web&&net?Accent:Warn;
            if(Environment.OSVersion.Version.Major<10 || arm && Environment.OSVersion.Version.Build<22000)
                problems.Add(arm?"Windows 11 on ARM64 is required.":"Windows 10 or newer is required.");
            if(!web)problems.Add("Install WebView2 Evergreen.");
            if(!net)problems.Add("Install "+dotnet+" or newer.");
            string desktop=Host.DesktopExe();
            try{app.VerifyPackage();}catch(Exception ex){problems.Add(ex.Message);}
            if(step==0&&problems.Count==0){
                if(!Host.ValidRoot(Host.NormalizeRoot(root.Text)))root.Text=Host.DetectRoot();
                status.Text=desktop.Length>0?"Comfy Desktop detected. Review the selected folder on the next screen.":"Comfy Desktop was not found. Install it above or continue to choose an existing launcher.";
                status.ForeColor=desktop.Length>0?Accent:Warn;
            }
            if(step==1) {
                string value=Host.NormalizeRoot(root.Text);
                bool custom=!String.IsNullOrWhiteSpace(launcher.Text);
                if(!Host.ValidRoot(value))problems.Add("Choose a ComfyUI folder with models and custom_nodes.");
                if(!custom&&desktop.Length==0)problems.Add("Select a ComfyUI launcher or go Back to install Comfy Desktop.");
                bool portable=Host.ValidRoot(value)&&File.Exists(Path.Combine(value,"main.py"))&&Directory.Exists(Path.Combine(value,"..","python_embeded"));
                if(!custom&&portable)problems.Add("Choose your portable ComfyUI launch script.");
                try{Host.Launcher(launcher.Text);Host.Port(port.Text);}catch(Exception ex){problems.Add(ex.Message);}
                connection.Text=custom?"Studio will use the selected launcher.":desktop.Length>0&&!portable?"Studio will start Comfy Desktop when needed.":"Choose the launcher for this installation.";
                if(problems.Count==0) {
                    status.Text="Ready. Changed files will be backed up. Your workflows and models stay in place.";
                    status.ForeColor=Accent;
                }
            }
            ready=problems.Count==0;
            if(!ready){status.Text=String.Join(" ",problems);status.ForeColor=Warn;}
            tips.SetToolTip(status,status.Text);next.Enabled=ready;
        }
        void Next() {
            if(step==2) {
                if(Host.IsRunning(app.Exe)){
                    MessageBox.Show(this,"Save your work, close the running Studio window and reopen Studio to use the new settings.",Text);
                    return;
                }
                Open(app.Exe); Close(); return;
            }
            Recheck();if(!ready)return;
            if(step==0){ShowPage(1);return;}
            try{
                UseWaitCursor=true;next.Enabled=false;
                string notes=app.Install(root.Text,launcher.Text,port.Text);
                done.Text=notes.Length>0?"Installed with a shortcut warning.\n"+notes:
                    "Open Generation Studio from your desktop or Start menu. It will connect to ComfyUI and start your selected launcher if needed.";
                donePage.Controls["backups"].Visible=app.Saved>0;
                ShowPage(2);
            }catch(Exception ex){
                MessageBox.Show(this,ex.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);Recheck();
            }finally{UseWaitCursor=false;}
        }
    }

    static class Program {
        [STAThread]
        public static void Main() {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
                bool fresh;
                using(var single=new Mutex(true,@"Local\Local.GenerationStudio.Setup",out fresh)){
                    if(!fresh){MessageBox.Show("Setup is already running.","Generation Studio");return;}
                    Application.Run(new Wizard(Installer.Current()));
                }
            }catch(Exception ex){MessageBox.Show(ex.Message,"Generation Studio Setup",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
        }
    }
}
