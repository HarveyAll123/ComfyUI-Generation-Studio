package studio.generation.remote;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.*;
import android.os.*;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.*;
import android.view.inputmethod.EditorInfo;
import android.webkit.*;
import android.widget.*;
import java.io.*;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int BASE=0xff101113,CARD=0xff1d1f22,EDGE=0xff33363b,LIME=0xffd0fa65,
        WHITE=0xfff7f8fa,MUTED=0xffb0b4bc,TEXT=0xff17200d,PICK=10,PHOTO=11,MOVIE=12,SAVE=13;
    private final ExecutorService pool=Executors.newFixedThreadPool(3);
    private Vault vault;
    private WebView web;
    private LinearLayout shell;
    private TextView state;
    private EditText address;
    private Endpoint.Client current;
    private int generation;
    private ValueCallback<Uri[]> chooser;
    private Uri capture;
    private Pending pending;
    private boolean foreground, connecting;
    private final ArrayList<Uri> captures=new ArrayList<>();

    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if(Build.VERSION.SDK_INT>=33){
            setRecentsScreenshotEnabled(false);
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::back);
        }
        vault=new Vault(this);
        shell=column();
        shell.setBackgroundColor(BASE);
        shell.setOnApplyWindowInsetsListener((v,insets)->{
            if(Build.VERSION.SDK_INT>=30){
                Insets s=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(s.left,s.top,s.right,s.bottom);
                return WindowInsets.CONSUMED;
            }
            return insets;
        });
        setContentView(shell);
        home();
    }
    private void back(){if(web!=null||connecting)home();else finish();}
    @Override public void onBackPressed(){back();}
    @Override protected void onPause(){
        foreground=false;
        if(web!=null){
            web.evaluateJavascript("window.studioCover?.();document.querySelectorAll('audio,video').forEach(x=>x.pause())",null);
            web.onPause();
        }
        super.onPause();
    }
    @Override protected void onResume(){super.onResume();foreground=true;if(web!=null)web.onResume();}
    @Override protected void onDestroy(){clear();pool.shutdownNow();super.onDestroy();}
    private void clear(){
        generation++;connecting=false;
        if(current!=null)current.closed=true;
        current=null;
        if(chooser!=null){chooser.onReceiveValue(null);chooser=null;}
        pending=null;
        shell.removeAllViews();
        if(web!=null){
            web.removeJavascriptInterface("StudioAndroid");
            web.stopLoading();
            web.destroy();web=null;
        }
        for(Uri uri:captures)Captures.resolve(this,uri).delete();
        captures.clear();
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private void message(String value){Toast.makeText(this,value,Toast.LENGTH_LONG).show();}
    private LinearLayout column(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    private LinearLayout row(){LinearLayout l=new LinearLayout(this);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
    private LinearLayout.LayoutParams box(int width,int height,int top){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(width,height);p.topMargin=dp(top);return p;
    }
    private TextView text(String value,int size,int color,boolean strong){
        TextView t=new TextView(this);t.setText(value);t.setTextColor(color);t.setTextSize(size);
        t.setTypeface(Typeface.create("sans-serif",strong?Typeface.BOLD:Typeface.NORMAL));t.setLineSpacing(dp(3),1);return t;
    }
    private GradientDrawable surface(int color,int radius){
        GradientDrawable bg=new GradientDrawable();bg.setColor(color);bg.setCornerRadius(dp(radius));
        if(color==CARD)bg.setStroke(dp(1),EDGE);return bg;
    }
    private Button action(String title,boolean main,Runnable click){
        Button b=new Button(this);b.setText(title);b.setTextSize(14);b.setAllCaps(false);
        b.setTypeface(Typeface.DEFAULT_BOLD);b.setTextColor(main?TEXT:WHITE);b.setBackground(surface(main?LIME:CARD,14));
        b.setPadding(dp(15),dp(10),dp(15),dp(10));b.setOnClickListener(v->click.run());return b;
    }
    private LinearLayout header(){
        LinearLayout r=row();
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.icon);
        r.addView(logo,dp(33),dp(33));
        TextView title=text("Studio Remote",18,WHITE,true);title.setPadding(dp(10),0,0,0);
        r.addView(title,new LinearLayout.LayoutParams(0,-2,1));return r;
    }
    private void home(){
        clear();
        ScrollView scroll=new ScrollView(this);
        LinearLayout body=column();body.setPadding(dp(24),dp(26),dp(24),dp(36));
        scroll.addView(body,new FrameLayout.LayoutParams(-1,-2));
        shell.addView(scroll,-1,-1);
        body.addView(header(),box(-1,-2,0));
        TextView title=text("Your computers",28,WHITE,true);title.setLetterSpacing(-.035f);
        body.addView(title,box(-1,-2,36));
        body.addView(text("Create on your phone. Your computer runs the models and keeps the originals.",15,MUTED,false),box(-1,-2,8));
        String recent=vault.prefs.getString("last","");
        List<String> hosts=new ArrayList<>();
        for(String key:vault.prefs.getAll().keySet())if(key.startsWith("pin:"))hosts.add(key.substring(4));
        Collections.sort(hosts);if(hosts.remove(recent))hosts.add(0,recent);
        for(String host:hosts){
            LinearLayout card=row();card.setBackground(surface(CARD,18));card.setPadding(dp(15),dp(12),dp(8),dp(12));
            LinearLayout info=column();
            info.addView(text(host,16,WHITE,true));
            info.addView(text("Tap to connect",12,LIME,false),box(-1,-2,4));
            card.addView(info,new LinearLayout.LayoutParams(0,-2,1));
            info.setOnClickListener(v->connect(host));card.setOnClickListener(v->connect(host));
            card.addView(action("Remove",false,()->remove(host)));body.addView(card,box(-1,-2,14));
        }
        if(!hosts.isEmpty())body.addView(text("For Chat, Director and PC Library, open Phone on your computer and choose Enable workspace for this phone.",14,MUTED,false),box(-1,-2,18));
        TextView label=text(hosts.isEmpty()?"CONNECT TO STUDIO":"ADD A COMPUTER",12,LIME,true);
        label.setLetterSpacing(.11f);body.addView(label,box(-1,-2,32));
        body.addView(text("On your PC open Phone and enable the remote. Enter the private address it displays.",14,MUTED,false),box(-1,-2,10));
        address=new EditText(this);address.setSingleLine(true);address.setTextColor(WHITE);address.setHintTextColor(MUTED);
        address.setHint("192.168.1.20");address.setBackground(surface(CARD,14));address.setPadding(dp(14),dp(12),dp(14),dp(12));
        // USB setup may suggest an address, never credentials, a pin or automatic trust.
        if(hosts.isEmpty()&&getIntent().hasExtra("studio_address")){
            try{
                String suggested=getIntent().getStringExtra("studio_address");
                if(suggested!=null&&suggested.equals(new Endpoint(suggested).host))address.setText(suggested);
            }catch(IllegalArgumentException ignored){}
            getIntent().removeExtra("studio_address");
        }
        address.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setOnEditorActionListener((v,a,e)->{if(a==EditorInfo.IME_ACTION_GO){connect(v.getText().toString());return true;}return false;});
        body.addView(address,box(-1,dp(56),16));
        body.addView(action("Connect",true,()->connect(address.getText().toString())),box(-1,dp(52),12));
        state=text("",14,MUTED,false);body.addView(state,box(-1,-2,12));
        body.addView(text("Away from home? Connect both devices to your private Tailscale network. In Studio, select the Tailscale address under Phone. Keep Studio open.",13,MUTED,false),box(-1,-2,16));
        body.addView(text("On trusted Wi-Fi you can also use a local address. Always match the certificate before pairing.",13,MUTED,false),box(-1,-2,8));
    }
    private void forget(String host,String pin){
        vault.saveSession(pin,"");vault.prefs.edit().remove("pin:"+host).apply();home();
    }
    private void remove(String host){
        String pin=vault.prefs.getString("pin:"+host,"");
        new AlertDialog.Builder(this).setTitle("Remove "+host+"?")
          .setMessage("Studio will forget this PC and request removal on the computer. If offline, remove this phone on the PC too. Submitted jobs can finish.")
          .setNegativeButton("Keep",null).setPositiveButton("Remove",(dialog,w)->{
            if(connecting)return;connecting=true;int epoch=++generation;
            state.setText("Removing computer…");
            pool.execute(()->{
                boolean ok=false;
                try{Endpoint ep=new Endpoint(host);
                    ok=ep.new Client(pin,vault).post("/phone","application/json","{\"op\":\"forget\"}".getBytes(StandardCharsets.UTF_8)).status==200;
                }catch(Exception ignored){}
                final boolean done=ok;
                runOnUiThread(()->{if(epoch==generation){forget(host,pin);message(done?"Computer removed.":"Removed here. Check trusted devices on the computer.");}});
            });
          }).show();
    }
    private void connect(String value){
        if(connecting)return;
        final Endpoint ep;
        try{ep=new Endpoint(value);}catch(Exception e){state.setText("Enter a private IPv4 address or Studio HTTPS address on port 8643.");return;}
        connecting=true;int epoch=++generation;
        state.setText("Checking "+ep.host+"…");
        pool.execute(()->{
            try{
                String pin=ep.discover();
                runOnUiThread(()->{
                    if(epoch!=generation)return;connecting=false;
                    if(!foreground){state.setText("Tap Connect to try again.");return;}
                    String old=vault.prefs.getString("pin:"+ep.host,"");
                    if(old.equals(pin)){showStudio(ep,pin);return;}
                    if(!old.isEmpty()){state.setText("Certificate changed. Verify the PC and remove its previous entry before pairing again.");return;}
                    state.setText("");
                    TextView fingerprint=text(pin.replaceAll("(.{2})(?!$)","$1:").replaceAll("(.{23}):","$1\n"),15,LIME,true);
                    fingerprint.setTypeface(Typeface.MONOSPACE);fingerprint.setGravity(Gravity.CENTER);
                    fingerprint.setPadding(dp(18),dp(10),dp(18),dp(14));
                    new AlertDialog.Builder(this).setTitle("Verify "+ep.host)
                       .setMessage("Compare the full SHA-256 fingerprint below with Verify certificate on your computer. Only continue if every pair matches.")
                       .setView(fingerprint).setNegativeButton("Cancel",null)
                       .setPositiveButton("Matches",(d,w)->{if(epoch==generation&&foreground)showStudio(ep,pin);}).show();
                });
            }catch(Exception e){runOnUiThread(()->{if(epoch==generation){connecting=false;state.setText("Cannot verify this computer. Check the remote, address, date and private network.");}});}
        });
    }
    private static WebResourceResponse blocked(){
        return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    private byte[] readAsset(String path)throws IOException{return Endpoint.read(getAssets().open(path),128*1024);}
    private void showStudio(Endpoint ep,String pin){
        clear();
        final Endpoint.Client client;
        try{client=ep.new Client(pin,vault);}catch(Exception e){home();message("Could not initialize secure connection.");return;}
        current=client;
        vault.prefs.edit().putString("pin:"+ep.host,pin).putString("last",ep.host).apply();
        LinearLayout toolbar=row();toolbar.setPadding(dp(12),dp(2),dp(12),dp(2));
        Button leave=action("‹  Computers",false,this::home);
        leave.setBackground(null);leave.setTextColor(LIME);leave.setPadding(0,0,0,0);
        toolbar.addView(leave,new LinearLayout.LayoutParams(-2,dp(44)));
        TextView ip=text(ep.host,13,MUTED,false);ip.setGravity(Gravity.END);toolbar.addView(ip,new LinearLayout.LayoutParams(0,-2,1));
        shell.addView(toolbar,box(-1,-2,0));
        web=new WebView(this);web.setBackgroundColor(BASE);
        WebSettings settings=web.getSettings();
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);settings.setGeolocationEnabled(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(false);
        final Bridge bridge=new Bridge(ep,client);
        web.addJavascriptInterface(bridge,"StudioAndroid");
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){
                String link=req.getUrl().toString();
                if(ep.download(link)&&req.hasGesture())bridge.save(link);
                return !ep.path(link).equals("/");
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req){
                final String url=req.getUrl().toString();
                if(client.closed||!"GET".equals(req.getMethod()))return blocked();
                try{
                    if(url.equals(ep.origin+"/android-bridge.js"))
                        return new WebResourceResponse("application/javascript","UTF-8",new ByteArrayInputStream(readAsset("bridge.js")));
                    String path=ep.path(url);
                    if(path.isEmpty()||ep.download(url))return blocked();
                    HttpsURLConnection c=client.open(path,req.getRequestHeaders().get("Range"));
                    int status=c.getResponseCode();
                    if(status!=200&&status!=206){c.disconnect();throw new IOException();}
                    String type=c.getContentType().split(";")[0];
                    Map<String,String> headers=new HashMap<>();
                    for(String key:new String[]{"Content-Range","Content-Length","Accept-Ranges","Content-Type"})
                        if(c.getHeaderField(key)!=null)headers.put(key,c.getHeaderField(key));
                    headers.put("Cache-Control","no-store");
                    headers.put("Referrer-Policy","no-referrer");
                    headers.put("Content-Security-Policy","default-src 'self'; object-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; connect-src 'none'; img-src 'self' blob: data:; media-src 'self' blob:");
                    InputStream body=c.getInputStream();
                    if(path.equals("/")){
                        String html=new String(Endpoint.read(body,256*1024),StandardCharsets.UTF_8);
                        html=html.replace("<head>","<head><script src=\"/android-bridge.js\"></script>");
                        body=new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8));
                        headers.remove("Content-Length");
                    }
                    return new WebResourceResponse(type,type.startsWith("text/")?"UTF-8":null,status,
                        status==200?"OK":"Partial Content",headers,body);
                }catch(Exception e){
                    if(req.isForMainFrame())runOnUiThread(()->{if(client==current){home();state.setText("Connection lost. Check Studio on the computer.");}});
                    return blocked();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView w,ValueCallback<Uri[]> result,FileChooserParams options){
                if(client!=current||chooser!=null)return false;
                chooser=result;
                String filters=String.join(",",options.getAcceptTypes()).toLowerCase(Locale.ROOT);
                boolean video=filters.contains("video"),audio=filters.contains("audio")||filters.contains(".wav");
                boolean multi=options.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE;
                List<String> choices=new ArrayList<>();
                List<Runnable> actions=new ArrayList<>();
                if(multi&&(video||audio)){
                    choices.add("Choose multiple file types");
                    actions.add(()->pick(PICK,filters,multi));
                }
                choices.add("Images · JPG, PNG, WebP");
                actions.add(()->pick(PICK,"image/",multi));
                if(video){
                    choices.add("Videos · MP4");
                    actions.add(()->pick(PICK,"video/",multi));
                }
                if(audio){
                    choices.add("Audio · WAV");
                    actions.add(()->pick(PICK,"audio/",multi));
                }
                choices.add("Take photo");
                actions.add(()->pick(PHOTO,"",false));
                if(video){
                    choices.add("Record video");
                    actions.add(()->pick(MOVIE,"",false));
                }
                new AlertDialog.Builder(MainActivity.this).setTitle("Add references")
                    .setItems(choices.toArray(new String[0]),(d,which)->actions.get(which).run())
                    .setOnCancelListener(d->finishPick(null)).show();
                return true;
            }
        });
        web.setDownloadListener((link,agent,disposition,mime,size)->bridge.save(link));
        shell.addView(web,new LinearLayout.LayoutParams(-1,0,1));
        web.loadUrl(ep.origin+"/"+(ep.code.isEmpty()?"":"#"+ep.code));
    }
    public final class Bridge {
        final Endpoint ep;
        final Endpoint.Client client;
        private int upload;
        private ByteArrayOutputStream chunks;
        Bridge(Endpoint ep,Endpoint.Client client){this.ep=ep;this.client=client;}
        @JavascriptInterface public synchronized boolean chunk(int id,String encoded){
            if(client.closed||encoded.length()>262144)return false;
            if(chunks==null||id!=upload){chunks=new ByteArrayOutputStream();upload=id;}
            try{
                byte[] bytes=android.util.Base64.decode(encoded,android.util.Base64.NO_WRAP);
                if(chunks.size()+bytes.length>24*1024*1024)return false;
                chunks.write(bytes,0,bytes.length);return true;
            }catch(IllegalArgumentException e){return false;}
        }
        @JavascriptInterface public synchronized void submit(int id,String path,String mime,String text){
            if(client.closed)return;
            byte[] payload;
            if(path.equals("/upload")&&chunks!=null&&upload==id){
                payload=chunks.toByteArray();chunks=null;
            }else payload=text.getBytes(StandardCharsets.UTF_8);
            pool.execute(()->{
                Endpoint.Reply reply;
                try{reply=client.post(path,mime,payload);}
                catch(Exception e){reply=new Endpoint.Reply(0,"");}
                String js="window.__studioReply("+id+","+reply.status+","+JSONObject.quote(reply.body)+")";
                runOnUiThread(()->{if(current==client)web.evaluateJavascript(js,null);});
            });
        }
        @JavascriptInterface public void forget(){
            runOnUiThread(()->{if(current==client)MainActivity.this.forget(ep.host,client.pin);});
        }
        @JavascriptInterface public void save(String url){
            if(!ep.download(url))return;
            runOnUiThread(()->{if(current==client&&pending==null&&foreground)prepareDownload(client,ep.path(url));});
        }
    }
    private static final class Pending {
        final Endpoint.Client client;
        final String path;
        MediaDownload file;
        Pending(Endpoint.Client c,String p){client=c;path=p;}
    }
    private void prepareDownload(Endpoint.Client client,String path){
        Pending item=new Pending(client,path);pending=item;
        pool.execute(()->{
            try{
                String query=path.substring(0,path.indexOf('?'))+"?download=1";
                HttpsURLConnection c=client.open(query,null);
                try{
                    c.setRequestMethod("HEAD");
                    if(c.getResponseCode()!=200)throw new IOException();
                    item.file=new MediaDownload(c.getHeaderField("Content-Disposition"),
                        c.getHeaderFieldLong("Content-Length",-1),path.endsWith("?small=1"));
                }finally{c.disconnect();}
                runOnUiThread(()->{
                    if(pending!=item)return;
                    if(!foreground){pending=null;return;}
                    chooseDestination(item);
                });
            }catch(Exception e){runOnUiThread(()->{if(pending==item){pending=null;message("File unavailable. Reconnect to Studio and try again.");}});}
        });
    }
    private void chooseDestination(Pending item){
        MediaDownload file=item.file;
        String size=file.compact?"Smaller copy with reduced quality.":"Original quality · "+
            android.text.format.Formatter.formatFileSize(this,file.length)+" · Includes metadata.";
        String library=file.audio()?"Music":"Gallery";
        new AlertDialog.Builder(this).setTitle(file.compact?"Save phone copy?":"Save original?")
            .setMessage(size+"\n\nFiles saved to "+library+" are visible outside Studio and may sync to your cloud backup.")
            .setPositiveButton("Save to "+library,(dialog,w)->{
                if(pending==item&&foreground)saveTo(item,null);
                else if(pending==item)pending=null;
            })
            .setNeutralButton("Files…",(dialog,w)->{
                if(pending!=item)return;
                if(!foreground){pending=null;return;}
                try{
                    Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(file.mime);i.putExtra(Intent.EXTRA_TITLE,file.name);
                    startActivityForResult(i,SAVE);
                }catch(ActivityNotFoundException e){pending=null;message("Open your Files app to enable saving.");}
            })
            .setNegativeButton("Cancel",(d,w)->pending=null)
            .setOnCancelListener(d->pending=null).show();
    }
    private Uri newLibraryEntry(ContentResolver resolver,MediaDownload file)throws IOException{
        String volume=MediaStore.VOLUME_EXTERNAL_PRIMARY;
        Uri collection=file.audio()?MediaStore.Audio.Media.getContentUri(volume):
            file.video()?MediaStore.Video.Media.getContentUri(volume):MediaStore.Images.Media.getContentUri(volume);
        String folder=file.audio()?Environment.DIRECTORY_MUSIC:
            file.video()?Environment.DIRECTORY_MOVIES:Environment.DIRECTORY_PICTURES;
        ContentValues values=new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME,file.name);
        values.put(MediaStore.MediaColumns.MIME_TYPE,file.mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH,folder+"/Generation Studio/");
        values.put(MediaStore.MediaColumns.IS_PENDING,1);
        Uri entry=resolver.insert(collection,values);
        if(entry==null)throw new IOException("Cannot create media");
        return entry;
    }
    private void saveTo(Pending item,Uri document){
        if(document!=null&&(!"content".equals(document.getScheme())||Captures.AUTHORITY.equals(document.getAuthority()))){
            pending=null;message("Select a file in Files.");return;
        }
        message(item.file.compact?"Saving smaller copy…":"Saving original…");
        pool.execute(()->{
            ContentResolver resolver=getContentResolver();
            Uri entry=null;
            boolean done=false;
            try{
                HttpsURLConnection c=item.client.open(item.path,null);
                try{
                    if(c.getResponseCode()!=200)throw new IOException();
                    if(!item.file.compact){
                        MediaDownload actual=new MediaDownload(c.getHeaderField("Content-Disposition"),c.getContentLengthLong(),false);
                        if(!actual.name.equals(item.file.name)||actual.length!=item.file.length)throw new IOException();
                    }
                    if(document==null)entry=newLibraryEntry(resolver,item.file);
                    try(InputStream in=c.getInputStream();OutputStream out=resolver.openOutputStream(document==null?entry:document,"w")){
                        item.file.copy(in,out,c.getContentLengthLong());
                    }
                    if(entry!=null){
                        ContentValues publish=new ContentValues();
                        publish.put(MediaStore.MediaColumns.IS_PENDING,0);
                        if(resolver.update(entry,publish,null,null)!=1)throw new IOException();
                    }
                    done=true;
                }finally{c.disconnect();}
            }catch(Exception e){
                if(entry!=null&&!done)try{resolver.delete(entry,null,null);}catch(Exception ignored){}
            }
            final boolean saved=done;
            runOnUiThread(()->{
                if(pending==item)pending=null;
                if(isDestroyed())return;
                if(saved)message(document!=null?"Saved to Files.":item.file.audio()?"Saved to Music / Generation Studio.":"Saved to Gallery / Generation Studio.");
                else message(document==null?"Could not save. Check your connection and storage or try Files.":"Download interrupted. Check the file before retrying.");
            });
        });
    }
    private void pick(int choice,String filters,boolean multi){
        try{
            if(choice==PICK){
                Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                ArrayList<String> types=new ArrayList<>();
                if(filters.contains("image"))Collections.addAll(types,"image/png","image/jpeg","image/webp");
                if(filters.contains("video"))types.add("video/mp4");
                if(filters.contains("audio")||filters.contains(".wav"))Collections.addAll(types,"audio/wav","audio/x-wav","audio/wave","audio/vnd.wave");
                pick.putExtra(Intent.EXTRA_MIME_TYPES,types.toArray(new String[0]));
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,multi);
                startActivityForResult(pick,PICK);return;
            }
            boolean video=choice==MOVIE;
            capture=Captures.create(this,video);captures.add(capture);
            Intent camera=new Intent(video?MediaStore.ACTION_VIDEO_CAPTURE:MediaStore.ACTION_IMAGE_CAPTURE);
            camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);
            camera.setClipData(ClipData.newRawUri("Studio camera",capture));
            camera.putExtra(MediaStore.EXTRA_OUTPUT,capture);
            if(video){
                camera.putExtra(MediaStore.EXTRA_DURATION_LIMIT,15);
                camera.putExtra(MediaStore.EXTRA_SIZE_LIMIT,24L*1024*1024);
            }
            startActivityForResult(camera,video?MOVIE:PHOTO);
        }catch(Exception e){message("Camera or Files unavailable. Select a saved file instead.");finishPick(null);}
    }
    private void finishPick(Uri[] files){
        ValueCallback<Uri[]> callback=chooser;chooser=null;
        if(callback!=null)callback.onReceiveValue(files);
    }
    @Override protected void onActivityResult(int request,int status,Intent data){
        super.onActivityResult(request,status,data);
        if(request==SAVE){
            Pending item=pending;
            if(status==RESULT_OK&&item!=null&&data!=null&&data.getData()!=null)saveTo(item,data.getData());
            else pending=null;
            return;
        }
        if(chooser==null)return;
        if(status!=RESULT_OK){finishPick(null);return;}
        if(request==MOVIE||request==PHOTO){
            if(capture!=null){
                revokeUriPermission(capture,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                if(Captures.resolve(this,capture).length()>0){finishPick(new Uri[]{capture});capture=null;return;}
            }
        }
        ArrayList<Uri> files=new ArrayList<>();
        if(data!=null&&data.getClipData()!=null){
            ClipData clips=data.getClipData();
            for(int i=0;i<clips.getItemCount();i++)files.add(clips.getItemAt(i).getUri());
        }else if(data!=null&&data.getData()!=null)files.add(data.getData());
        for(Uri uri:files){
            if(uri==null||!"content".equals(uri.getScheme())||Captures.AUTHORITY.equals(uri.getAuthority())){
                message("Select a file from the system Files picker.");finishPick(null);return;
            }
        }
        finishPick(files.isEmpty()?null:files.toArray(new Uri[0]));
    }
}
