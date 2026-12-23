# Exercises the Windows folder resolver only. No WebView, Explorer, or real ComfyUI.
$ErrorActionPreference='Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    $dir=[IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot 'proof\library')).FullName
    $refs=Join-Path $PSScriptRoot '..\..\windows\x64'
    if(!(Test-Path -LiteralPath $refs -PathType Container)){$refs=Join-Path $PSScriptRoot '..\bin'}
    $cs="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    $source=Join-Path $dir 'CheckLibrary.cs'
    $exe=Join-Path $dir 'CheckLibrary.exe'
@'
using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

static class CheckLibrary {
    static string root=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    static void Expect(bool ok,string label){if(!ok)throw new Exception(label);}
    static void Respond(TcpListener server,string path,object body){
        using(var client=server.AcceptTcpClient())
        using(var stream=client.GetStream())
        using(var reader=new StreamReader(stream)){
            stream.ReadTimeout=3000;
            string line=reader.ReadLine();
            Expect(line.StartsWith("GET "+path+" "),"Unexpected endpoint");
            while(!String.IsNullOrEmpty(reader.ReadLine())){}
            string json=new JavaScriptSerializer().Serialize(body);
            byte[] data=Encoding.UTF8.GetBytes(json);
            byte[] headers=Encoding.ASCII.GetBytes("HTTP/1.1 "+(body==null?"404 Not Found":"200 OK")+
                "\r\nContent-Type: application/json\r\nContent-Length: "+data.Length+"\r\nConnection: close\r\n\r\n");
            stream.Write(headers,0,headers.Length);stream.Write(data,0,data.Length);
        }
    }
    static void Resolve(string api,string expected,params string[] argv){
        var server=new TcpListener(IPAddress.Loopback,0);
        server.Start();
        try{
            var stub=Task.Run(()=>{
                Respond(server,"/api/generation-studio/library-folder",api==null?null:new{directory=api});
                if(api==null)Respond(server,"/api/system_stats",new{system=new{argv}});
            });
            using(var probe=new Probe()){
                probe.Port=((IPEndPoint)server.LocalEndpoint).Port;
                var result=probe.LibraryFolder(root,CancellationToken.None).GetAwaiter().GetResult();
                Expect(stub.Wait(3500),"Missing request");
                Expect(result==expected,"Unexpected path "+result);
            }
        }finally{server.Stop();}
    }
    static int Main(){
        try{
            string output=Path.Combine(root,"Saved Results");
            string expected=Path.Combine(output,"H3_Studio");
            string fallback=Path.Combine(root,@"output\H3_Studio");
            string viaBase=Path.Combine(output,@"output\H3_Studio");
            string absent=Path.Combine(root,@"absent\H3_Studio");
            Directory.CreateDirectory(expected);
            Resolve(expected.Replace('\\','/')+"/",expected);
            Resolve(absent,absent);
            Resolve(@"\\invalid\share\H3_Studio",null);
            Resolve(null,expected,"--output-directory",output,"--base-directory",root);
            Resolve(null,expected,"--base-directory="+root,"--output-directory="+output);
            Resolve(null,viaBase,"--base-directory",output);
            Resolve(null,viaBase,"--output-directory","relative","--base-directory="+output);
            Resolve(null,fallback,"--output-directory","C:");
            Resolve(null,fallback);
            Expect(Probe.LibraryExists(expected),"Existing local directory");
            Expect(!Probe.LibraryExists(absent)&&!Directory.Exists(absent),"Missing folder");
            foreach(var path in new[]{null,"",@"C:relative\H3_Studio",@"\relative\H3_Studio",@"\\?\C:\H3_Studio",
                "file:///C:/H3_Studio","https://invalid/H3_Studio","//invalid/share/H3_Studio",
                root+@"\..\H3_Studio",root+@"\bogus:foo\H3_Studio",root+@"\OtherH3_Studio",expected+@"\other"})
                Expect(Probe.LibraryPath(path)==null,"Invalid directory accepted");
            Console.WriteLine("Library route, legacy flags, default, first render and local path checks passed.");
            return 0;
        }catch(Exception error){Console.Error.WriteLine(error);return 1;}
    }
}
'@ | Set-Content -LiteralPath $source -Encoding utf8
    & $cs /nologo /t:exe /main:CheckLibrary /platform:x64 /codepage:65001 "/out:$exe" /r:System.Drawing.dll /r:System.Core.dll /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll "/r:$refs\Microsoft.Web.WebView2.Core.dll" "/r:$refs\Microsoft.Web.WebView2.WinForms.dll" Studio.cs ReadyPopup.cs $source
    if($LASTEXITCODE -ne 0){throw 'Library check failed to compile'}
    & $exe
    if($LASTEXITCODE -ne 0){throw 'Library check failed'}
}finally{Pop-Location}

