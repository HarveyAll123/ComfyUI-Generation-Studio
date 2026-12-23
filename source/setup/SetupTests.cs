using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using LocalStudioSetup;

static class SetupTests {
    static void Assert(bool ok,string note) {
        if(!ok)throw new Exception("Failed "+note);
        Console.WriteLine("OK "+note);
    }
    static void Save(string dest,string text) {
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        File.WriteAllText(dest,text);
    }
    static void Link(string path,string target){
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
        dynamic shortcut=shell.CreateShortcut(path);
        shortcut.TargetPath=target;shortcut.Save();
        Marshal.FinalReleaseComObject((object)shortcut);
        Marshal.FinalReleaseComObject((object)shell);
    }
    static string Target(string path){
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell",true));
        dynamic shortcut=shell.CreateShortcut(path);
        string target=shortcut.TargetPath;
        Marshal.FinalReleaseComObject((object)shortcut);
        Marshal.FinalReleaseComObject((object)shell);
        return target;
    }
    [STAThread]
    public static void Main(){
        string here=Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        var temp=Directory.CreateDirectory(Path.Combine(here,"qa-temp-"+Guid.NewGuid().ToString("N").Substring(0,7))).FullName;
        string desktop=Path.Combine(temp,"Desktop"),programs=Path.Combine(temp,"Start"),home=Path.Combine(temp,"Studio"),pkg=Path.Combine(temp,@"package\windows"),arch=Host.Architecture();
        string setup=Path.Combine(pkg,"SetupStudio.exe"),ext=Path.Combine(temp,@"package\local_generation_studio"),portable=Path.Combine(temp,"ComfyUI_windows_portable"),root=Path.Combine(portable,"ComfyUI");
        string target=Path.Combine(root,@"custom_nodes\local_generation_studio"),launch=Path.Combine(portable,"Run local.cmd");
        Directory.CreateDirectory(Path.Combine(root,"models"));
        Directory.CreateDirectory(Path.Combine(root,"custom_nodes"));
        Directory.CreateDirectory(Path.Combine(portable,"python_embeded"));
        Save(Path.Combine(root,"main.py"),"# test");
        Save(launch,"@echo off");
        Save(setup,"setup");
        foreach(string cpu in new[]{"x64","arm64"})
            foreach(string file in Installer.BinNames) Save(Path.Combine(pkg,cpu,file),cpu+" "+file);
        foreach(string name in new[]{"__init__.py","device_info.py","creations.py","workers.py","README.md",@"web\index.html",@"web\studio.mjs",@"web\extension.js",@"web\graphs\x.json",@"web\art\test.svg",@"__pycache__\test.pyc",@"web\workspace.css",@"web\history.mjs",@"web\queue.mjs",@"web\capacity.mjs"})
            Save(Path.Combine(ext,name),name+" Local.GenerationStudio");
        Installer app=new Installer(setup,home,desktop,programs,arch);
        Console.WriteLine(arch+" NET="+Host.HasFramework(arch)+" WebView2="+Host.HasWebView()+" AutoDesktop="+(Host.DesktopExe().Length>0));
        app.VerifyPackage();
        Assert(Host.NormalizeRoot(portable)==root,"nested ComfyUI discovery");
        Assert(Host.ValidRoot(root),"root checks");
        Assert(Host.Launcher(launch)==launch,"explicit launcher");
        foreach(var value in new[]{launch+" --foo",setup,"Z:relative.exe",@"\\host\path\a.exe"}) {
            try{Host.Launcher(value);throw new Exception("invalid launcher accepted");}catch(IOException){}
        }
        Assert(Host.Port("8188")=="8188"&&Host.Port("")=="","port settings");
        string result=app.Install(portable,launch,"8188");
        Assert(result=="","install");
        Assert(File.ReadAllText(app.Exe).StartsWith(arch),"package architecture");
        foreach(string notice in new[]{"LICENSE.txt","NOTICE.txt"})
            Assert(File.ReadAllText(Path.Combine(app.Bin,notice))==arch+" "+notice,"preserve Microsoft SDK "+notice);
        Assert(File.Exists(Path.Combine(target,"device_info.py"))&&File.Exists(Path.Combine(target,@"web\graphs\x.json"))&&!File.Exists(Path.Combine(target,@"__pycache__\test.pyc")),"payload filtering");
        Assert(File.Exists(Path.Combine(app.StoredExt,"__init__.py")),"backup extension for repair");
        var ini=app.ReadSettings();
        Assert(ini["Launcher"]==launch&&ini["Port"]=="8188"&&ini["Root"]==root,"complete ini");
        string lnk=Path.Combine(desktop,"Generation Studio.lnk");
        Assert(Target(lnk)==app.Exe&&Target(Path.Combine(programs,"Generation Studio.lnk"))==app.Exe,"shortcut creation");
        Link(lnk,setup);
        Save(Path.Combine(target,@"web\graphs\user.json"),"USER");
        Save(Path.Combine(target,@"web\studio.mjs"),"USER OLD");
        File.AppendAllText(app.Ini,"Theme=dark\r\n");
        string installedSetup=Path.Combine(app.Bin,"SetupStudio.exe");
        Installer repair=new Installer(installedSetup,home,desktop,programs,arch);
        Assert(repair.Repair,"repair mode");
        result=repair.Install(root,"","");
        Assert(result.Contains("Existing shortcut")&&Target(lnk)==setup,"preserve unrelated shortcut");
        Assert(File.ReadAllText(Path.Combine(target,@"web\graphs\user.json"))=="USER","preserve user files");
        Assert(File.ReadAllText(Path.Combine(repair.Backup,@"comfy\web\studio.mjs"))=="USER OLD","changed file backups");
        ini=repair.ReadSettings();
        Assert(!ini.ContainsKey("Port")&&!ini.ContainsKey("Launcher")&&ini["Theme"]=="dark","auto mode with other settings retained");
        Save(Path.Combine(target,@"web\extension.js"),"unknown extension");
        Save(Path.Combine(pkg,arch,"LICENSE.txt"),"replacement");
        try{app.Install(root,launch,"8188");throw new Exception("unknown extension accepted");}catch(IOException){}
        Assert(File.ReadAllText(Path.Combine(app.Bin,"LICENSE.txt")).StartsWith(arch)&&File.ReadAllText(Path.Combine(target,@"web\extension.js"))=="unknown extension","transaction rollback and conflict prevention");
        Save(app.Exe,"UNRELATED");
        try{app.Install(root,launch,"8188");throw new Exception("unrelated app accepted");}catch(IOException){}
        Assert(File.ReadAllText(app.Exe)=="UNRELATED","preserve unrelated executable");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using(var form=new Wizard(repair)){
            form.ShowInTaskbar=false; form.Opacity=0; form.StartPosition=FormStartPosition.Manual;
            form.Location=new Point(-20000,-20000);form.Show(); Application.DoEvents();
            foreach(int page in new[]{0,1}) {
                typeof(Wizard).GetMethod("ShowPage",BindingFlags.Instance|BindingFlags.NonPublic).Invoke(form,new object[]{page});
                Application.DoEvents();
                using(var snap=new Bitmap(form.Width,form.Height)) {
                    form.DrawToBitmap(snap,new Rectangle(0,0,snap.Width,snap.Height));
                    snap.Save(Path.Combine(here,"page-"+page+".png"));
                }
            }
        }
        Console.WriteLine("All tests passed. Isolated files in "+temp);
    }
}
