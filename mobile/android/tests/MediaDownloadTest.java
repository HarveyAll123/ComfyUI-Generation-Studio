package studio.generation.remote;

import java.io.*;
import java.util.Arrays;

public class MediaDownloadTest {
    private static MediaDownload file(String name,boolean compact)throws IOException{
        return new MediaDownload("attachment; filename=\""+name+"\"",140003,compact);
    }
    public static void main(String[] args)throws Exception{
        byte[] source=new byte[140003];
        for(int i=0;i<source.length;i++)source[i]=(byte)(i*31);
        for(String ext:new String[]{"png","JPG","jpeg","webp","mp4","webm","mov","flac","wav","ogg","mp3","opus"}){
            String name="h3-text_00001_."+ext;
            MediaDownload d=file(name,false);
            assert d.name.equals(name)&&d.length==source.length;
            assert d.audio()==ext.matches("flac|wav|ogg|mp3|opus");
            assert d.video()==ext.matches("mp4|webm|mov");
            ByteArrayOutputStream target=new ByteArrayOutputStream();
            d.copy(new ByteArrayInputStream(source),target,source.length);
            assert Arrays.equals(source,target.toByteArray());
        }
        for(String name:new String[]{"../../x.jpg","x.exe","part.mp4.txt","x.png/other.png"}){
            try{file(name,false);throw new AssertionError(name);}catch(IOException expected){}
        }
        MediaDownload original=file("test.mp4",false);
        for(int size:new int[]{source.length-1,source.length+1,-1,0}){
            try{original.copy(new ByteArrayInputStream(source),new ByteArrayOutputStream(),size);
                throw new AssertionError();}catch(IOException expected){}
        }
        try{original.copy(new ByteArrayInputStream(new byte[91]),new ByteArrayOutputStream(),source.length);
            throw new AssertionError();}catch(IOException expected){}
        assert file("test.png",true).name.equals("Studio-mobile.jpg");
        assert file("test.mp4",true).name.equals("Studio-mobile.mp4");
        System.out.println("Original media, exact byte transfers, compact copies and incomplete download checks passed.");
    }
}
