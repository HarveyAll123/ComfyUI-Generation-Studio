package studio.generation.remote;

import java.io.*;
import java.util.Locale;
import java.util.regex.*;

/** Metadata from the pinned Studio result endpoint. No paths or arbitrary file types. */
final class MediaDownload {
    private static final Pattern FILE=Pattern.compile(
        "attachment;\\s*filename=\"([a-z0-9_-]{1,201}\\.([a-z0-9]+))\"",Pattern.CASE_INSENSITIVE);
    final String name,mime;
    final long length;
    final boolean compact;
    MediaDownload(String disposition,long originalSize,boolean compact)throws IOException{
        Matcher match=FILE.matcher(disposition==null?"":disposition);
        if(!match.matches()||originalSize<=0)throw new IOException("Invalid file information");
        String type;
        switch(match.group(2).toLowerCase(Locale.ROOT)){
            case "png":type="image/png";break;
            case "jpg":case "jpeg":type="image/jpeg";break;
            case "webp":type="image/webp";break;
            case "mp4":type="video/mp4";break;
            case "webm":type="video/webm";break;
            case "mov":type="video/quicktime";break;
            case "wav":type="audio/wav";break;
            case "flac":type="audio/flac";break;
            case "mp3":type="audio/mpeg";break;
            case "ogg":type="audio/ogg";break;
            case "opus":type="audio/opus";break;
            default:throw new IOException("Unsupported media");
        }
        this.compact=compact;
        if(compact){
            if(type.startsWith("image/")){name="Studio-mobile.jpg";mime="image/jpeg";}
            else if(type.equals("video/mp4")){name="Studio-mobile.mp4";mime=type;}
            else throw new IOException("No compact export");
            length=-1;
        }else{
            name=match.group(1);mime=type;length=originalSize;
        }
    }
    boolean audio(){return mime.startsWith("audio/");}
    boolean video(){return mime.startsWith("video/");}
    void copy(InputStream in,OutputStream out,long size)throws IOException{
        if(out==null||size<=0||(!compact&&size!=length))throw new IOException("File size unavailable or changed");
        byte[] bytes=new byte[65536];
        long count=0;
        for(int n;(n=in.read(bytes))!=-1;){
            if(Thread.currentThread().isInterrupted()||n>size-count)throw new IOException("Transfer interrupted");
            out.write(bytes,0,n);
            count+=n;
        }
        if(count!=size)throw new IOException("Incomplete download");
    }
}
