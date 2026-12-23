using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

namespace LocalStudioSetup {
    internal static class Host {
        [DllImport("kernel32.dll")] static extern void GetNativeSystemInfo(IntPtr buffer);
        internal static string Architecture() {
            IntPtr buf = Marshal.AllocHGlobal(128);
            try {
                GetNativeSystemInfo(buf);
                switch(Marshal.ReadInt16(buf)) { case 9: return "x64"; case 12: return "arm64"; default: return "unsupported"; }
            } finally { Marshal.FreeHGlobal(buf); }
        }
        internal static string Hardware() {
            var values=new List<string>();
            try {
                using(var s=new ManagementObjectSearcher("SELECT Name FROM Win32_VideoController"))
                using(var results=s.Get()) foreach(ManagementObject item in results) {
                    string name=Convert.ToString(item["Name"]);
                    if(!String.IsNullOrWhiteSpace(name)) values.Add(name);
                }
            } catch { }
            return values.Count>0?String.Join("  ·  ",values.Distinct()):"Graphics adapter unavailable";
        }
        static string Reg(RegistryHive h,RegistryView v,string name,string field) {
            try {
                using(RegistryKey r=RegistryKey.OpenBaseKey(h,v))
                using(RegistryKey k=r.OpenSubKey(name)) return k==null?"":Convert.ToString(k.GetValue(field));
            } catch { return ""; }
        }
        internal static bool HasWebView() {
            const string name=@"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
            foreach(var hive in new[]{RegistryHive.LocalMachine,RegistryHive.CurrentUser})
                foreach(var view in new[]{RegistryView.Registry32,RegistryView.Registry64}) {
                    Version v;
                    if(Version.TryParse(Reg(hive,view,name,"pv"),out v) && v.Major>0) return true;
                }
            return false;
        }
        internal static bool HasFramework(string arch) {
            int release;
            return Int32.TryParse(Reg(RegistryHive.LocalMachine, RegistryView.Registry32,
                @"SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full","Release"),out release)
                && release >= (arch=="arm64"?533320:528040);
        }
        internal static string DesktopExe() {
            foreach (string folder in new[] { Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)+@"\Programs",
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles)}) {
                if(String.IsNullOrEmpty(folder)) continue;
                foreach(string rel in new[] { @"ComfyUI\Comfy Desktop\Comfy Desktop.exe", @"Comfy Desktop\Comfy Desktop.exe", @"ComfyUI\ComfyUI.exe", @"ComfyUI\ComfyUI Desktop.exe" }) {
                    string f=Path.Combine(folder,rel); if(File.Exists(f)) return f;
                }
            }
            return "";
        }
        internal static string DetectRoot() {
            string docs=Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            string home=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            var candidates=new[]{docs, Path.Combine(home,"Documents"),Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),Path.Combine(home,"Downloads"),home};
            foreach(string dir in candidates) foreach(string sub in new[]{"ComfyUI","ComfyUI_windows_portable","ComfyUI_windows_portable_nvidia","ComfyUI_windows_portable_amd","ComfyUI_windows_portable_intel"}) {
                if(String.IsNullOrEmpty(dir)) continue;
                string path=NormalizeRoot(Path.Combine(dir,sub));
                if(ValidRoot(path)) return path;
            }
            return "";
        }
        internal static bool ValidRoot(string p) {
            return !String.IsNullOrWhiteSpace(p) && Directory.Exists(Path.Combine(p,"models")) && Directory.Exists(Path.Combine(p,"custom_nodes"));
        }
        internal static string LocalPath(string value) {
            string raw=(value??"").Trim().Trim('"');
            if(raw.Length<3 || !Char.IsLetter(raw[0]) || raw[1]!=':' || !(raw[2]=='\\'||raw[2]=='/') ||
               raw.Substring(2).IndexOf(':')>=0 || raw.IndexOfAny(new[]{'\r','\n','\0'})>=0)
                throw new IOException("Choose a full path on a local drive.");
            string path=Path.GetFullPath(raw);
            if(path.Length>3) path=path.TrimEnd('\\');
            return path;
        }
        internal static string NormalizeRoot(string value) {
            try {
                string folder=LocalPath(value);
                if(ValidRoot(folder)) return folder;
                foreach(var rel in new[]{@"ComfyUI",@"ComfyUI_windows_portable\ComfyUI"}) {
                    var nested=Path.Combine(folder,rel);
                    if(ValidRoot(nested)) return nested;
                }
                return folder;
            } catch { return ""; }
        }
        internal static string Launcher(string value) {
            if(String.IsNullOrWhiteSpace(value)) return "";
            string f=LocalPath(value);
            var accepted=new[]{".bat",".cmd",".exe"};
            if(!accepted.Contains(Path.GetExtension(f),StringComparer.OrdinalIgnoreCase)||!File.Exists(f))
                throw new IOException("Select an existing .bat, .cmd or .exe launcher without arguments.");
            if(new[]{"SetupStudio.exe","GenerationStudio.exe"}.Contains(Path.GetFileName(f),StringComparer.OrdinalIgnoreCase))
                throw new IOException("Select the ComfyUI launcher instead of a Studio executable.");
            return f;
        }
        internal static string Port(string value) {
            string input=(value??"").Trim();
            if(input.Length==0) return "";
            int p;
            if(!Int32.TryParse(input,out p)||p<1||p>65535) throw new IOException("Enter a port from 1 to 65535, or leave it blank for automatic detection.");
            return p.ToString();
        }
        internal static bool Same(string a,string b) {
            return String.Equals(Path.GetFullPath(a).TrimEnd('\\'),Path.GetFullPath(b).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase);
        }
        internal static bool IsInside(string parent,string child) {
            return Path.GetFullPath(child).StartsWith(Path.GetFullPath(parent).TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase);
        }
        internal static void NoRedirect(string p) {
            if((Directory.Exists(p)||File.Exists(p)) && (File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)
                throw new IOException("A setup destination or package file redirects elsewhere. Use an ordinary folder for Studio files.\n"+p);
        }
        internal static bool IsRunning(string path) {
            foreach(var process in Process.GetProcessesByName("GenerationStudio")) using(process) {
                try {if(Same(process.MainModule.FileName,path))return true;} catch {}
            }
            return false;
        }
    }

    internal sealed class Installer {
        internal const string Slug="local_generation_studio";
        internal static readonly string[] BinNames={"GenerationStudio.exe","GenerationStudio.exe.config","Studio.ico",
            "Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","WebView2Loader.dll","LICENSE.txt","NOTICE.txt"};
        internal readonly string Base,Bin,Setup,Exe,Ini,Package,SourceBin,SourceExt,StoredExt,Desktop,Programs,Arch;
        internal readonly bool Repair;
        internal Installer(string setup,string installBase,string desktop,string programs,string arch) {
            Setup=Path.GetFullPath(setup); Base=Path.GetFullPath(installBase);
            Desktop=desktop; Programs=programs; Arch=arch;
            Package=Path.GetDirectoryName(Setup);
            Bin=Path.Combine(Base,"bin"); Ini=Path.Combine(Bin,"studio.ini"); Exe=Path.Combine(Bin,"GenerationStudio.exe");
            Repair=Host.Same(Bin,Package);
            StoredExt=Path.Combine(Base,"extension",Slug);
            SourceExt=Repair?StoredExt:Path.GetFullPath(Path.Combine(Package,"..",Slug));
            SourceBin=Repair?Bin:Path.Combine(Package,Arch);
        }
        internal static Installer Current() {
            return new Installer(System.Windows.Forms.Application.ExecutablePath,
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"GenerationStudio"),
                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                Environment.GetFolderPath(Environment.SpecialFolder.Programs), Host.Architecture());
        }
        internal void VerifyPackage() {
            if(Arch!="x64"&&Arch!="arm64") throw new IOException("Studio requires x64 Windows or Windows 11 on ARM64.");
            foreach(var name in BinNames) CheckSource(Path.Combine(SourceBin,name));
            foreach(var name in new[]{"__init__.py","device_info.py","creations.py","workers.py",@"web\extension.js",@"web\index.html",@"web\studio.mjs",
                    @"web\workspace.css",@"web\history.mjs",@"web\queue.mjs",@"web\capacity.mjs"})
                CheckSource(Path.Combine(SourceExt,name));
        }
        static void CheckSource(string file) {
            if(!File.Exists(file)||new FileInfo(file).Length==0) throw new IOException("A setup file is missing. Extract the full package and run SetupStudio again.\n"+file);
            Host.NoRedirect(file);
        }
        internal Dictionary<string,string> ReadSettings() {
            var map=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            if(File.Exists(Ini)) foreach(var line in File.ReadAllLines(Ini)) {
                int i=line.IndexOf('=');if(i>0)map[line.Substring(0,i).Trim()]=line.Substring(i+1).Trim();
            }
            return map;
        }
        byte[] Settings(string root,string launcher,string port) {
            var lines = File.Exists(Ini)?File.ReadAllLines(Ini).ToList():new List<string>();
            lines.RemoveAll(line=>{
                int i=line.IndexOf('=');
                return i>0&&new[]{"Root","Launcher","Port"}.Contains(line.Substring(0,i).Trim(),StringComparer.OrdinalIgnoreCase);
            });
            lines.Insert(0,"Root="+root);
            if(launcher.Length>0) lines.Add("Launcher="+launcher);
            if(port.Length>0)lines.Add("Port="+port);
            return new UTF8Encoding(false).GetBytes(String.Join(Environment.NewLine,lines)+Environment.NewLine);
        }
        static IEnumerable<string> WebFiles(string path) {
            Host.NoRedirect(path);
            foreach(string f in Directory.EnumerateFiles(path)) {
                if(new[]{".html",".mjs",".js",".css",".json",".svg",".ico",".txt",".woff",".woff2",".png",".jpg",".webp"}.Contains(Path.GetExtension(f),StringComparer.OrdinalIgnoreCase)) {
                    Host.NoRedirect(f); yield return f;
                }
            }
            foreach(string sub in Directory.EnumerateDirectories(path)) {
                if(Path.GetFileName(sub).StartsWith(".")||Path.GetFileName(sub)=="__pycache__")continue;
                foreach(string f in WebFiles(sub))yield return f;
            }
        }
        internal string Backup;
        internal int Saved;
        readonly List<Action> undo=new List<Action>();
        static void CheckPath(string top,string dest) {
            if(!Host.IsInside(top,dest))throw new IOException("Invalid setup path.");
            for(var p=dest;!Host.Same(p,top);p=Path.GetDirectoryName(p))Host.NoRedirect(p);
            Host.NoRedirect(top);
        }
        static void Replace(string dest,byte[] bytes) {
            string dir=Path.GetDirectoryName(dest);
            Directory.CreateDirectory(dir);
            string temp=Path.Combine(dir,".studio-"+Guid.NewGuid().ToString("N")+".tmp");
            try {
                File.WriteAllBytes(temp,bytes);
                if(File.Exists(dest))File.Replace(temp,dest,null,true);else File.Move(temp,dest);
            } finally { if(File.Exists(temp))File.Delete(temp); }
        }
        void Put(string top,string dest,byte[] source,string section) {
            CheckPath(top,dest);
            var current=File.Exists(dest)?File.ReadAllBytes(dest):null;
            if(current!=null && current.SequenceEqual(source)) return;
            if(current!=null) {
                string rel=dest.Substring(top.TrimEnd('\\').Length+1);
                string backup=Path.Combine(Backup,section,rel);
                CheckPath(Base,backup);
                Directory.CreateDirectory(Path.GetDirectoryName(backup));
                File.WriteAllBytes(backup,current);
                Saved++;
            }
            Replace(dest,source);
            undo.Add(delegate {
                if(current==null)File.Delete(dest);
                else Replace(dest,current);
            });
        }
        void CopyExtension(string target,string section) {
            Host.NoRedirect(SourceExt);
            if(Host.Same(SourceExt,target)) return;
            if(Host.IsInside(SourceExt,target)||Host.IsInside(target,SourceExt))throw new IOException("Select a ComfyUI root outside the extracted package.");
            Host.NoRedirect(target);
            if(Directory.Exists(target)&&Directory.EnumerateFileSystemEntries(target).Any()) {
                string marker=Path.Combine(target,@"web\extension.js");
                CheckPath(target,marker);
                if(!File.Exists(marker)||!File.ReadAllText(marker).Contains("Local.GenerationStudio"))
                    throw new IOException("This folder already contains a different extension. Choose another ComfyUI installation or move the existing folder first.\n"+target);
            }
            var content=Directory.EnumerateFiles(SourceExt).Where(f=>Path.GetExtension(f).Equals(".py",StringComparison.OrdinalIgnoreCase)||Path.GetFileName(f).Equals("README.md",StringComparison.OrdinalIgnoreCase))
                .Concat(WebFiles(Path.Combine(SourceExt,"web")));
            foreach(var f in content) {
                Host.NoRedirect(f);
                var rel=f.Substring(SourceExt.Length+1);
                Put(target,Path.Combine(target,rel),File.ReadAllBytes(f),section);
            }
        }
        internal string Install(string root,string launcher,string port) {
            root=Host.NormalizeRoot(root);
            if(!Host.ValidRoot(root)) throw new IOException("Choose a ComfyUI folder that contains models and custom_nodes.");
            launcher=Host.Launcher(launcher);
            port=Host.Port(port);
            VerifyPackage();
            var custom=Path.Combine(root,"custom_nodes");
            string target=Path.Combine(custom,Slug);
            Host.NoRedirect(custom);
            Host.NoRedirect(Base);
            Host.NoRedirect(Bin);
            Host.NoRedirect(Path.Combine(Base,"extension"));
            Host.NoRedirect(Ini);
            if(!Repair && File.Exists(Exe)) {
                Host.NoRedirect(Exe);
                string product=FileVersionInfo.GetVersionInfo(Exe).ProductName;
                if(product!="Generation Studio" && !File.ReadAllBytes(Exe).SequenceEqual(File.ReadAllBytes(Path.Combine(SourceBin,"GenerationStudio.exe"))))
                    throw new IOException("An unrelated application occupies this path. No files were changed.\n"+Exe);
            }
            bool running=Host.IsRunning(Exe);
            if(!Repair&&running) throw new IOException("Close Generation Studio, then try again. Save any work before closing.");
            Backup=Path.Combine(Base,"backups",DateTime.Now.ToString("yyyyMMdd-HHmmss")+"-"+Guid.NewGuid().ToString("N").Substring(0,6));
            Saved=0;undo.Clear();
            try {
                if(!Repair) {
                    foreach(string file in BinNames)
                        Put(Base,Path.Combine(Bin,file),File.ReadAllBytes(Path.Combine(SourceBin,file)),"app");
                    Put(Base,Path.Combine(Bin,"SetupStudio.exe"),File.ReadAllBytes(Setup),"app");
                    CopyExtension(StoredExt,"repair");
                }
                CopyExtension(target,"comfy");
                Put(Base,Ini,Settings(root,launcher,port),"app");
            } catch(Exception ex) {
                bool failed=false;
                for(int i=undo.Count-1;i>=0;i--)try{undo[i]();}catch{failed=true;}
                if(failed)throw new IOException("Setup stopped before all changes could be restored. Check "+Backup+"\n"+ex.Message,ex);
                throw;
            } finally {undo.Clear();}
            var notes=new List<string>();
            foreach(string dir in new[]{Desktop,Programs}) {
                if(String.IsNullOrWhiteSpace(dir)){notes.Add("Shortcut location unavailable.");continue;}
                try{CreateShortcut(dir);}catch(Exception ex){notes.Add("Shortcut skipped. "+ex.Message);}
            }
            return String.Join("\n",notes);
        }
        void CreateShortcut(string folder) {
            Directory.CreateDirectory(folder);
            string path=Path.Combine(folder,"Generation Studio.lnk");
            Host.NoRedirect(path);
            Type type=Type.GetTypeFromProgID("WScript.Shell",true);
            dynamic shell=Activator.CreateInstance(type);
            object link=null;
            try{
                link=shell.CreateShortcut(path);
                dynamic shortcut=link;
                if(File.Exists(path)) {
                    string target=shortcut.TargetPath;
                    if(String.IsNullOrWhiteSpace(target)||!Host.Same(target,Exe)||!String.IsNullOrWhiteSpace((string)shortcut.Arguments))
                        throw new IOException("Existing shortcut kept at "+path);
                }
                shortcut.TargetPath=Exe;
                shortcut.WorkingDirectory=Bin;
                shortcut.Description="Create images and video with ComfyUI";
                shortcut.IconLocation=Path.Combine(Bin,"Studio.ico")+",0";
                shortcut.Save();
            } finally {
                if(link!=null) Marshal.FinalReleaseComObject(link);
                Marshal.FinalReleaseComObject((object)shell);
            }
        }
    }
}
