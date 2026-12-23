using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
class MockComfy{
 static void Main(){
  var dir=AppDomain.CurrentDomain.BaseDirectory;
  int port=int.Parse(File.ReadAllText(Path.Combine(dir,"port.txt")));
  File.AppendAllText(Path.Combine(dir,"starts.txt"),"launched\n");
  var server=new TcpListener(IPAddress.Loopback,port);
  server.Start();
  DateTime end=DateTime.Now.AddSeconds(18);
  try{while(DateTime.Now<end){
     if(!server.Pending()){Thread.Sleep(60);continue;}
     using(var client=server.AcceptTcpClient())using(var stream=client.GetStream()){
      stream.ReadTimeout=2000;
      try{
      using(var reader=new StreamReader(stream)){
       string first=reader.ReadLine();while(!String.IsNullOrEmpty(reader.ReadLine())){}
       bool stats=first.Contains("/api/system_stats");
       string data=stats?"{\"system\":{\"comfyui_version\":\"0.47.0\"},\"devices\":[]}":"<!doctype html><html data-studio-ready='true'><body>Test stub<!-- studio.mjs studio.css --></body></html>";
       string mime=stats?"application/json":"text/html";
       var bytes=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: "+mime+"\r\nContent-Length: "+data.Length+"\r\nConnection: close\r\n\r\n"+data);
       stream.Write(bytes,0,bytes.Length);
      }}catch(IOException){}
     }
  }}finally{server.Stop();}
 }
}
