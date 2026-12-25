package studio.generation.remote;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.*;
import java.util.*;
import java.util.regex.*;
import javax.net.ssl.*;

/** One address and one exact X.509 certificate per trusted Studio installation. */
final class Endpoint {
    private static final Pattern INPUT=Pattern.compile("(?i)(?:https://)?([0-9.]+)(?::8643)?/?(?:#([0-9]{8}))?");
    private static final Pattern COOKIE=Pattern.compile("^(__Host-studio-remote=[A-Za-z0-9_-]{40,64});");
    private static final Set<String> STATIC=new HashSet<>(Arrays.asList("/", "/remote.mjs","/remote.css","/logo.svg",
        "/notify.js","/manifest.webmanifest","/icon-192.png","/icon-512.png","/favicon.ico"));
    final String host, origin, code;
    Endpoint(String raw) {
        Matcher match=INPUT.matcher(raw.trim());
        if(!match.matches())throw new IllegalArgumentException();
        host=match.group(1);
        String[] fields=host.split("\\.",-1);
        if(fields.length!=4)throw new IllegalArgumentException();
        int[] ip=new int[4];
        for(int i=0;i<4;i++){
            if(!fields[i].matches("0|[1-9][0-9]{0,2}")||(ip[i]=Integer.parseInt(fields[i]))>255)
                throw new IllegalArgumentException();
        }
        if(!(ip[0]==10 || ip[0]==172&&ip[1]>=16&&ip[1]<32 ||
            ip[0]==192&&ip[1]==168 || ip[0]==100&&ip[1]>=64&&ip[1]<128))
            throw new IllegalArgumentException();
        origin="https://"+host+":8643";
        code=match.group(2)==null?"":match.group(2);
    }
    String path(String url){
        if(!url.startsWith(origin+"/"))return "";
        String p=url.substring(origin.length());
        if(p.equals("/#"+code))return "/";
        return STATIC.contains(p)||p.matches("/result/[a-f0-9]{24}(?:\\?(?:small|download|preview)=1)?")?p:"";
    }
    boolean download(String url){
        String p=path(url);return p.endsWith("?download=1")||p.endsWith("?small=1");
    }
    // The compressed assets are application code only. Never decode a media
    // download, change byte-range semantics or compress a private response.
    static boolean compressible(String path){
        return path.equals("/remote.css")||path.equals("/remote.mjs");
    }
    static InputStream staticBody(String path,String coding,InputStream body)throws IOException{
        if(coding==null||coding.equalsIgnoreCase("identity"))return body;
        try(InputStream stream=body){
            if(!compressible(path)||!"gzip".equalsIgnoreCase(coding))throw new IOException("Unsupported content encoding");
            return new ByteArrayInputStream(read(new java.util.zip.GZIPInputStream(stream),1024*1024));
        }
    }
    static String fingerprint(X509Certificate certificate) throws CertificateException {
        try{
            byte[] bytes=MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
            StringBuilder hex=new StringBuilder();
            for(byte b:bytes)hex.append(String.format(Locale.US,"%02X",b&255));
            return hex.toString();
        }catch(NoSuchAlgorithmException e){throw new CertificateException(e);}
    }
    private static final class Trust implements X509TrustManager {
        final String expected, host;
        String presented;
        Trust(String ip,String pin){host=ip;expected=pin;}
        public void checkClientTrusted(X509Certificate[] chain,String auth)throws CertificateException{
            throw new CertificateException();
        }
        public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
        public void checkServerTrusted(X509Certificate[] chain,String auth)throws CertificateException{
            if(chain==null||chain.length==0)throw new CertificateException("No certificate");
            X509Certificate leaf=chain[0];
            leaf.checkValidity();
            boolean validHost=false;
            Collection<List<?>> names=leaf.getSubjectAlternativeNames();
            if(names!=null)for(List<?> entry:names){
                if(entry.size()>=2 && Integer.valueOf(7).equals(entry.get(0))&&host.equals(entry.get(1)))validHost=true;
            }
            if(!validHost)throw new CertificateException("Address mismatch");
            presented=fingerprint(leaf);
            if(expected==null||!expected.equals(presented))throw new CertificateException("Unconfirmed certificate");
        }
    }
    private static SSLSocketFactory sockets(Trust verifier)throws GeneralSecurityException{
        SSLContext context=SSLContext.getInstance("TLS");
        context.init(null,new TrustManager[]{verifier},null);
        return context.getSocketFactory();
    }
    // Discovery stops during the handshake before accepting trust or sending HTTP.
    String discover() throws Exception{
        Trust probe=new Trust(host,null);
        try(Socket socket=new Socket()){
            socket.connect(new InetSocketAddress(host,8643),6500);
            try(SSLSocket tls=(SSLSocket)sockets(probe).createSocket(socket,host,8643,true)){
                tls.setSoTimeout(6500);
                try{tls.startHandshake();}catch(SSLException e){if(probe.presented!=null)return probe.presented;throw e;}
            }
        }
        throw new IOException("Unconfirmed server");
    }
    static byte[] read(InputStream in,int max)throws IOException{
        try(InputStream stream=in;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            if(in==null)return out.toByteArray();
            byte[] bytes=new byte[16384];
            for(int n;(n=stream.read(bytes))!=-1;){
                if(out.size()+n>max)throw new IOException("Response too large");
                out.write(bytes,0,n);
            }
            return out.toByteArray();
        }
    }
    interface Storage {
        String session(String key);
        void saveSession(String key,String value);
    }
    final class Client {
        final String pin;
        final Storage storage;
        final SSLSocketFactory tls;
        volatile boolean closed;
        Client(String pin,Storage storage)throws GeneralSecurityException{
            if(!pin.matches("[A-F0-9]{64}"))throw new CertificateException();
            this.pin=pin;
            this.storage=storage;
            tls=sockets(new Trust(host,pin));
        }
        HttpsURLConnection open(String path,String range)throws IOException{
            if(closed||!(path.equals("/phone")||path.equals("/upload")||path.equals(Endpoint.this.path(origin+path))))throw new IOException("Denied");
            if(path.isEmpty())throw new IOException("Invalid path");
            HttpsURLConnection c=(HttpsURLConnection)new URL(origin+path).openConnection(Proxy.NO_PROXY);
            c.setSSLSocketFactory(tls);
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(8000);c.setReadTimeout(path.startsWith("/result/")?90000:14000);
            c.setUseCaches(false);
            c.setRequestProperty("Origin",origin);
            c.setRequestProperty("Accept-Encoding",compressible(path)&&range==null?"gzip":"identity");
            String cookie=storage.session(pin);
            if(!cookie.isEmpty())c.setRequestProperty("Cookie",cookie);
            if(range!=null&&range.matches("bytes=[0-9]+-[0-9]*"))c.setRequestProperty("Range",range);
            return c;
        }
        Reply post(String path,String mime,byte[] body)throws IOException{
            if(!path.equals("/phone")&&!path.equals("/upload"))throw new IOException();
            if(path.equals("/phone")&&(!mime.equals("application/json")||body.length>65536))throw new IOException();
            if(path.equals("/upload")&&(!mime.matches("(image/(jpeg|png|webp)|video/mp4|audio/(wav|x-wav))")||body.length>24*1024*1024))throw new IOException();
            HttpsURLConnection c=open(path,null);
            try{
                c.setRequestMethod("POST");c.setDoOutput(true);c.setFixedLengthStreamingMode(body.length);
                c.setRequestProperty("Content-Type",mime);
                try(OutputStream sink=c.getOutputStream()){sink.write(body);}
                int status=c.getResponseCode();
                if(status>=300&&status<400)throw new IOException();
                String head=c.getHeaderField("Set-Cookie");
                if(!closed&&status==200&&head!=null&&head.startsWith("__Host-studio-remote=")){
                    Matcher value=COOKIE.matcher(head);
                    storage.saveSession(pin,value.find()?value.group(1):"");
                }
                String data=new String(read(status>=400?c.getErrorStream():c.getInputStream(),1024*1024),StandardCharsets.UTF_8);
                return new Reply(status,data);
            }finally{c.disconnect();}
        }
    }
    static final class Reply {
        final int status;final String body;
        Reply(int code,String data){status=code;body=data;}
    }
}
