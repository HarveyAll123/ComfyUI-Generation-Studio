package studio.generation.remote;
import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;
import java.util.UUID;

/** Only exposes new, randomly named camera outputs in the private cache. */
public final class Captures extends ContentProvider {
    static final String AUTHORITY="studio.generation.remote.capture";
    static Uri create(Context context,boolean video) throws IOException {
        File f=new File(context.getCacheDir(),"capture-"+UUID.randomUUID()+(video?".mp4":".jpg"));
        if(!f.createNewFile())throw new IOException();
        return Uri.parse("content://"+AUTHORITY+"/"+f.getName());
    }
    static File resolve(Context context,Uri uri){
        if(!AUTHORITY.equals(uri.getAuthority())||uri.getPathSegments().size()!=1||
            !uri.getLastPathSegment().matches("capture-[a-f0-9-]{36}\\.(jpg|mp4)"))throw new SecurityException();
        return new File(context.getCacheDir(),uri.getLastPathSegment());
    }
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){return resolve(getContext(),uri).getName().endsWith(".mp4")?"video/mp4":"image/jpeg";}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        File f=resolve(getContext(),uri);
        if(!f.isFile())throw new FileNotFoundException();
        return ParcelFileDescriptor.open(f,ParcelFileDescriptor.parseMode(mode));
    }
    @Override public Cursor query(Uri uri,String[] fields,String where,String[] args,String sort){
        File f=resolve(getContext(),uri);
        String[] keys=fields!=null?fields:new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor rows=new MatrixCursor(keys);
        MatrixCursor.RowBuilder row=rows.newRow();
        for(String field:keys)row.add(OpenableColumns.SIZE.equals(field)?f.length():OpenableColumns.DISPLAY_NAME.equals(field)?f.getName():null);
        return rows;
    }
    @Override public int delete(Uri uri,String w,String[] a){return 0;}
    @Override public Uri insert(Uri uri,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues v,String w,String[] a){throw new UnsupportedOperationException();}
}
