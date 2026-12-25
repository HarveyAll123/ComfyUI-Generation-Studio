package studio.generation.remote;

import android.app.*;
import android.content.*;
import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.net.*;
import android.os.*;
import android.os.ext.SdkExtensions;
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
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int BASE=0xff101113,CARD=0xff1d1f22,EDGE=0xff33363b,LIME=0xffd0fa65,
        WHITE=0xfff7f8fa,MUTED=0xffb0b4bc,TEXT=0xff17200d,WASH=0xff2a3120,RED=0xffff9898,
        PICK=10,PHOTO=11,MOVIE=12,SAVE=13,ALERTS=14;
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
    private Bridge alertRequest;
    private final Handler alertTimer=new Handler(Looper.getMainLooper());
    private boolean foreground, connecting;
    private boolean screenshotPrivacy=true;
    private Dialog openSheet;
    private final ArrayList<Uri> captures=new ArrayList<>();

    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        applyCapturePolicy();
        if(Build.VERSION.SDK_INT>=33){
            // Keep Recents private even when foreground screenshots are allowed.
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
    private void back(){
        WebView currentWeb=web;
        if(currentWeb==null){if(connecting)home();else finish();return;}
        currentWeb.evaluateJavascript("(() => { const sheet=[...document.querySelectorAll('dialog[open]')].pop();"+
            "if(sheet){sheet.close();return true}return false })()",handled->{
            if(currentWeb==web&&foreground&&!"true".equals(handled))home();
        });
    }
    @Override public void onBackPressed(){back();}
    private void protectWindow(Window window){
        int flag=WindowManager.LayoutParams.FLAG_SECURE;
        boolean block=!foreground||screenshotPrivacy;
        boolean protectedNow=(window.getAttributes().flags&flag)!=0;
        if(block!=protectedNow)window.setFlags(block?flag:0,flag);
    }
    private void applyCapturePolicy(){
        protectWindow(getWindow());
        if(openSheet!=null)protectWindow(openSheet.getWindow());
    }
    @Override protected void onPause(){
        foreground=false;
        applyCapturePolicy();
        if(web!=null){
            web.evaluateJavascript("window.studioCover?.();document.querySelectorAll('audio,video').forEach(x=>x.pause())",null);
            web.onPause();
        }
        super.onPause();
    }
    @Override protected void onResume(){
        super.onResume();foreground=true;applyCapturePolicy();
        if(web!=null){
            web.onResume();
            if(current!=null&&!current.closed)web.evaluateJavascript("window.studioResume?.()",null);
        }
    }
    @Override protected void onDestroy(){clear();pool.shutdownNow();super.onDestroy();}
    private void clear(){
        generation++;connecting=false;
        screenshotPrivacy=true;applyCapturePolicy();
        if(openSheet!=null){openSheet.dismiss();openSheet=null;}
        alertTimer.removeCallbacksAndMessages(null);
        if(current!=null)current.closed=true;
        current=null;
        if(chooser!=null)finishPick(null);
        pending=null;alertRequest=null;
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
    private RippleDrawable press(int color,int radius){
        return new RippleDrawable(ColorStateList.valueOf(color==LIME?0x33000000:0x22ffffff),
            surface(color,radius),surface(WHITE,radius));
    }
    private ImageView icon(int resource,int tint,int inset){
        ImageView image=new ImageView(this);image.setImageResource(resource);
        image.setColorFilter(tint);image.setPadding(dp(inset),dp(inset),dp(inset),dp(inset));
        return image;
    }
    private Button action(String title,boolean main,Runnable click){
        Button b=new Button(this);b.setText(title);b.setTextSize(14);b.setAllCaps(false);
        b.setTypeface(Typeface.DEFAULT_BOLD);b.setTextColor(main?TEXT:WHITE);b.setBackground(press(main?LIME:CARD,16));b.setStateListAnimator(null);
        b.setPadding(dp(15),dp(10),dp(15),dp(10));b.setOnClickListener(v->click.run());return b;
    }
    private Dialog sheet(int glyph,String heading,String detail,LinearLayout panel){
        if(openSheet!=null)openSheet.dismiss();
        Dialog dialog=new Dialog(this,android.R.style.Theme_Material_Dialog_NoActionBar);
        Window window=dialog.getWindow();
        openSheet=dialog;protectWindow(window);
        dialog.setOnDismissListener(d->{if(openSheet==dialog)openSheet=null;});
        window.setGravity(Gravity.BOTTOM);
        window.setBackgroundDrawableResource(android.R.color.transparent);
        ScrollView scroll=new ScrollView(this);scroll.setVerticalScrollBarEnabled(false);
        scroll.setPadding(dp(10),dp(14),dp(10),dp(10));
        panel.setPadding(dp(20),dp(18),dp(20),dp(20));panel.setBackground(surface(CARD,26));
        scroll.addView(panel,new FrameLayout.LayoutParams(-1,-2));
        LinearLayout head=row();
        ImageView symbol=icon(glyph,glyph==R.drawable.remove?RED:LIME,10);
        symbol.setBackground(surface(glyph==R.drawable.remove?0xff392428:WASH,14));
        head.addView(symbol,dp(44),dp(44));
        TextView title=text(heading,20,WHITE,true);title.setPadding(dp(12),0,0,0);
        head.addView(title,new LinearLayout.LayoutParams(0,-2,1));
        panel.addView(head);
        panel.addView(text(detail,15,MUTED,false),box(-1,-2,16));
        dialog.setContentView(scroll);
        window.setLayout(Math.min(getResources().getDisplayMetrics().widthPixels,dp(540)),-2);
        return dialog;
    }
    private Button sheetAction(LinearLayout panel,Dialog dialog,String title,boolean main,Runnable click){
        Button button=action(title,main,()->{dialog.dismiss();click.run();});
        if(!main)button.setBackground(press(BASE,16));
        panel.addView(button,box(-1,-2,main?20:8));
        return button;
    }
    private LinearLayout header(){
        LinearLayout r=row();
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.icon);
        r.addView(logo,dp(33),dp(33));
        TextView title=text("Studio Remote",18,WHITE,true);title.setPadding(dp(10),0,0,0);
        r.addView(title,new LinearLayout.LayoutParams(0,-2,1));return r;
    }
    private void openPlayListing(){
        if(!foreground)return;
        Uri listing=Uri.parse("https://play.google.com/store/apps/details?id=com.tailscale.ipn");
        try{
            startActivity(new Intent(Intent.ACTION_VIEW,listing).setPackage("com.android.vending"));
        }catch(ActivityNotFoundException|SecurityException unavailable){
            try{startActivity(new Intent(Intent.ACTION_VIEW,listing));}
            catch(ActivityNotFoundException|SecurityException blocked){
                message("Open Google Play and search for Tailscale by Tailscale Inc.");
            }
        }
    }
    private LinearLayout guideStep(LinearLayout list,String title,String detail){
        LinearLayout item=row();item.setGravity(Gravity.TOP);
        TextView index=text(Integer.toString(list.getChildCount()+1),14,LIME,true);
        index.setGravity(Gravity.CENTER);index.setBackground(surface(WASH,16));
        index.setMinWidth(dp(31));index.setMinHeight(dp(31));index.setPadding(dp(6),0,dp(6),0);
        item.addView(index);
        LinearLayout copy=column();copy.setPadding(dp(12),dp(4),0,0);
        copy.addView(text(title,16,WHITE,true));
        copy.addView(text(detail,14,MUTED,false),box(-1,-2,5));
        item.addView(copy,new LinearLayout.LayoutParams(0,-2,1));
        list.addView(item,box(-1,-2,18));
        return copy;
    }
    private void connectionGuide(){
        if(connecting||web!=null)return;
        LinearLayout panel=column(),steps=column(),tabs=row();
        Dialog dialog=sheet(R.drawable.computer,"How to connect",
            "Choose how this device will reach your computer.",panel);
        Button local=action("Same Wi-Fi / router",false,()->{}),vpn=action("Different networks",false,()->{});
        boolean stack=getResources().getConfiguration().screenWidthDp<360||getResources().getConfiguration().fontScale>1.15f;
        if(stack)tabs.setOrientation(LinearLayout.VERTICAL);
        tabs.setPadding(dp(4),dp(4),dp(4),dp(4));tabs.setBackground(surface(BASE,18));
        for(Button tab:new Button[]{local,vpn}){
            tab.setPadding(dp(4),dp(8),dp(4),dp(8));tab.setMinHeight(dp(44));
            tab.setSingleLine(false);tab.setMaxLines(Integer.MAX_VALUE);
            tabs.addView(tab,stack?box(-1,-2,0):new LinearLayout.LayoutParams(0,-2,1));
        }
        panel.addView(tabs,box(-1,-2,16));
        panel.addView(steps);
        View.OnClickListener choose=selection->{
            boolean away=selection==vpn;
            for(Button tab:new Button[]{local,vpn}){
                boolean active=tab==selection;
                tab.setSelected(active);tab.setBackground(press(active?LIME:BASE,14));
                tab.setTextColor(active?TEXT:MUTED);
            }
            steps.removeAllViews();
            if(away){
                LinearLayout install=guideStep(steps,"Get Tailscale",
                    "Install Tailscale on this phone from Google Play. On your computer, visit tailscale.com/download and install the app for your system.");
                Button store=action("Open Google Play",true,this::openPlayListing);
                store.setSingleLine(false);store.setMaxLines(Integer.MAX_VALUE);
                install.addView(store,box(-1,-2,10));
                guideStep(steps,"Link both devices",
                    "Open Tailscale and sign in with the same account on both devices. Allow the VPN setup. Connect to the same private network and find your computer in the phone’s Tailscale device list. You can use mobile data while the computer stays on Wi-Fi or Ethernet.");
            }else guideStep(steps,"Use the same router",
                "Join your home Wi-Fi on this phone. Connect your computer to that same network by Wi-Fi or Ethernet. Avoid guest Wi-Fi.");
            guideStep(steps,"Enable the remote","Open Phone in Generation Studio on the computer. Under Private network, choose "+
                (away?"the computer’s Tailscale address (100.x).":"its Wi-Fi or Ethernet address.")+
                " Select Enable remote and keep Studio open.");
            guideStep(steps,"Connect this phone","Tap Add a computer if needed. In Computer address, enter the full HTTPS address from Studio and tap Connect.");
            guideStep(steps,"Verify the computer","Open Verify certificate on the computer. Compare the entire SHA-256 fingerprint. Tap Fingerprints match only if every pair matches. Otherwise, cancel.");
            guideStep(steps,"Pair the devices","On the computer, choose Pair a phone. Enter your phone name and the 8-digit code here within two minutes. Tap Request access. Select Approve on the computer only if the 6 digits match on both screens.");
            guideStep(steps,"Optional workspace access","For Chat, Director and Library, choose Enable workspace beside your phone under Trusted devices. This also allows reading and deleting hidden chats.");
            guideStep(steps,"Draft or generate in Chat","Tap Draft to edit a prompt before opening it in Create. To start a job, send “Generate a video of the ocean” or say “Make it” after a complete draft. Your computer runs the models. Keep Studio open while the job finishes.");
            guideStep(steps,"Next time",(away?"Keep Tailscale connected on both devices. Never forward ports to the internet. ":"Stay on the same home network. ")+
                "Leave Studio open with the remote enabled. Tap the saved computer in Studio Remote.");
        };
        local.setOnClickListener(choose);vpn.setOnClickListener(choose);choose.onClick(local);
        sheetAction(panel,dialog,"Done",true,()->{});
        dialog.show();
    }
    private void home(){
        clear();
        ScrollView scroll=new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        LinearLayout body=column();body.setPadding(dp(20),dp(24),dp(20),dp(36));
        scroll.addView(body,new FrameLayout.LayoutParams(-1,-2,Gravity.CENTER_HORIZONTAL));
        scroll.addOnLayoutChangeListener((view,l,t,r,b,pl,pt,pr,pb)->{
            int gutter=Math.max(0,((r-l)-dp(540))/2);
            if(view.getPaddingLeft()!=gutter)view.setPadding(gutter,0,gutter,0);
        });
        shell.addView(scroll,-1,-1);
        body.addView(header(),box(-1,-2,0));
        String recent=vault.prefs.getString("last","");
        List<String> hosts=new ArrayList<>();
        for(String key:vault.prefs.getAll().keySet())if(key.startsWith("pin:"))hosts.add(key.substring(4));
        Collections.sort(hosts);if(hosts.remove(recent))hosts.add(0,recent);
        TextView title=text(hosts.isEmpty()?"Connect your computer":"Your computers",29,WHITE,true);
        title.setLetterSpacing(-.035f);body.addView(title,box(-1,-2,32));
        body.addView(text("Your models and originals stay on your computer.",15,MUTED,false),box(-1,-2,6));
        Button help=action("How to connect",false,this::connectionGuide);
        help.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.computer,0,0,0);
        help.setCompoundDrawableTintList(ColorStateList.valueOf(LIME));help.setCompoundDrawablePadding(dp(8));
        help.setBackground(press(WASH,16));help.setTextColor(LIME);
        help.setSingleLine(false);help.setMaxLines(Integer.MAX_VALUE);
        body.addView(help,box(-2,-2,12));
        for(String host:hosts){
            LinearLayout card=row();card.setBackground(surface(CARD,20));card.setPadding(dp(6),dp(6),dp(4),dp(6));
            LinearLayout open=row();open.setBackground(press(0,15));open.setPadding(dp(8),dp(10),0,dp(10));
            ImageView pc=icon(R.drawable.computer,LIME,10);pc.setBackground(surface(WASH,14));
            open.addView(pc,dp(44),dp(44));
            LinearLayout info=column();
            info.setPadding(dp(12),0,0,0);
            info.addView(text(host,16,WHITE,true));
            info.addView(text("Tap to connect",13,LIME,false),box(-1,-2,2));
            open.addView(info,new LinearLayout.LayoutParams(0,-2,1));
            open.setOnClickListener(v->connect(host));
            card.addView(open,new LinearLayout.LayoutParams(0,-2,1));
            ImageView trash=icon(R.drawable.remove,MUTED,14);
            trash.setBackground(press(0,24));trash.setContentDescription("Remove "+host);
            trash.setOnClickListener(v->{if(!connecting)remove(host);});
            card.addView(trash,dp(48),dp(48));body.addView(card,box(-1,-2,14));
        }
        LinearLayout form=column();form.setBackground(surface(CARD,20));
        form.setPadding(dp(16),dp(16),dp(16),dp(16));
        if(!hosts.isEmpty()){
            form.setVisibility(View.GONE);
            Button expand=action("Add a computer",false,()->{});
            expand.setBackground(press(0,16));expand.setTextColor(LIME);
            expand.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.add,0,0,0);
            expand.setCompoundDrawableTintList(ColorStateList.valueOf(LIME));
            expand.setCompoundDrawablePadding(dp(6));
            expand.setOnClickListener(v->{v.setVisibility(View.GONE);form.setVisibility(View.VISIBLE);});
            body.addView(expand,box(-2,-2,8));
        }
        form.addView(text("Computer address",16,WHITE,true));
        form.addView(text("Open Phone in Studio and enable the remote. Enter the private address shown there.",14,MUTED,false),box(-1,-2,6));
        address=new EditText(this);address.setSingleLine(true);address.setTextColor(WHITE);address.setHintTextColor(MUTED);
        address.setHint("192.168.1.20");address.setContentDescription("Computer address");address.setBackground(surface(BASE,14));address.setPadding(dp(14),dp(12),dp(14),dp(12));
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
        form.addView(address,box(-1,-2,16));
        form.addView(action("Connect",true,()->connect(address.getText().toString())),box(-1,-2,12));
        body.addView(form,box(-1,-2,18));
        state=text("",14,MUTED,false);state.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        body.addView(state,box(-1,-2,8));
        LinearLayout note=row();note.setGravity(Gravity.TOP);
        note.addView(icon(R.drawable.shield,LIME,1),dp(20),dp(20));
        TextView caption=text("Keep Studio open. Use trusted Wi-Fi or connect both devices to your private Tailscale network.",13,MUTED,false);
        caption.setPadding(dp(10),0,0,0);
        note.addView(caption,new LinearLayout.LayoutParams(0,-2,1));body.addView(note,box(-1,-2,8));
        if(!hosts.isEmpty())body.addView(text("For Chat, Director and Library, choose Phone → Enable workspace on your computer.",13,MUTED,false),box(-1,-2,16));
    }
    private void forget(String host,String pin){
        vault.saveSession(pin,"");vault.prefs.edit().remove("pin:"+host).remove("alerts:"+host).apply();home();
    }
    private void remove(String host){
        String pin=vault.prefs.getString("pin:"+host,"");
        LinearLayout panel=column();
        Dialog dialog=sheet(R.drawable.remove,"Remove "+host+"?",
            "Studio will forget this PC and request removal on the computer. If offline, remove this phone on the PC too. Submitted jobs can finish.",panel);
        Button remove=sheetAction(panel,dialog,"Remove computer",false,()->{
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
        });
        remove.setTextColor(RED);
        sheetAction(panel,dialog,"Keep computer",false,()->{});
        dialog.show();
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
                    LinearLayout panel=column();
                    Dialog dialog=sheet(R.drawable.shield,"Verify "+ep.host,
                        "Compare every pair with the SHA-256 fingerprint in Phone → Verify certificate on your computer.",panel);
                    fingerprint.setBackground(surface(BASE,14));
                    panel.addView(fingerprint,box(-1,-2,14));
                    panel.addView(text("If anything differs, cancel. A separate code will confirm pairing.",14,MUTED,false),box(-1,-2,14));
                    sheetAction(panel,dialog,"Fingerprints match",true,()->{if(epoch==generation&&foreground)showStudio(ep,pin);});
                    sheetAction(panel,dialog,"Cancel",false,()->{});
                    dialog.show();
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
        LinearLayout toolbar=row();toolbar.setPadding(dp(4),0,dp(14),0);
        Button leave=action("Computers",false,this::home);
        leave.setBackground(press(0,16));leave.setTextColor(WHITE);leave.setPadding(dp(2),0,dp(10),0);
        leave.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.back,0,0,0);
        leave.setCompoundDrawableTintList(ColorStateList.valueOf(LIME));
        toolbar.addView(leave,new LinearLayout.LayoutParams(-2,dp(44)));
        TextView ip=text(ep.host,12,MUTED,false);ip.setGravity(Gravity.END);ip.setSingleLine(true);
        toolbar.addView(ip,new LinearLayout.LayoutParams(0,-2,1));
        toolbar.addView(icon(R.drawable.shield,LIME,4),dp(24),dp(24));
        shell.addView(toolbar,box(-1,-2,0));
        web=new WebView(this);web.setBackgroundColor(BASE);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        WebSettings settings=web.getSettings();
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);settings.setGeolocationEnabled(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(false);
        final Bridge bridge=new Bridge(ep,client);
        bridge.updatePolling();
        web.addJavascriptInterface(bridge,"StudioAndroid");
        web.setWebViewClient(new WebViewClient(){
            @Override public void onPageStarted(WebView w,String url,Bitmap icon){
                if(w!=web||client!=current)return;
                screenshotPrivacy=true;applyCapturePolicy();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){
                if(!req.isForMainFrame())return true;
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
                    InputStream body=Endpoint.staticBody(path,c.getContentEncoding(),c.getInputStream());
                    if(Endpoint.compressible(path))headers.remove("Content-Length");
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
                boolean multi=options.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE;
                switch(AttachmentSource.from(filters,options.isCaptureEnabled())){
                    case PHOTO:pick(PHOTO,filters,false);break;
                    case MOVIE:pick(MOVIE,filters,false);break;
                    case GALLERY:gallery(filters,multi);break;
                    default:pick(PICK,filters,multi);
                }
                return true;
            }
        });
        web.setDownloadListener((link,agent,disposition,mime,size)->bridge.save(link));
        shell.addView(web,new LinearLayout.LayoutParams(-1,0,1));
        web.loadUrl(ep.origin+"/"+(ep.code.isEmpty()?"":"#"+ep.code));
    }
    @Override public void onRequestPermissionsResult(int id,String[] permissions,int[] granted){
        super.onRequestPermissionsResult(id,permissions,granted);
        if(id!=ALERTS||alertRequest==null)return;
        Bridge bridge=alertRequest;alertRequest=null;
        if(bridge.client==current)bridge.reportAlerts(granted.length>0&&granted[0]==android.content.pm.PackageManager.PERMISSION_GRANTED);
    }
    public final class Bridge {
        final Endpoint ep;
        final Endpoint.Client client;
        private final WebView page=web;
        private int upload;
        private int alertEpoch;
        private long cursor=-1;
        private ByteArrayOutputStream chunks;
        Bridge(Endpoint ep,Endpoint.Client client){this.ep=ep;this.client=client;}
        private boolean activeGuide(){
            if(!foreground||current!=client||client.closed||page!=web||!page.isShown())return false;
            String url=page.getUrl();
            return url!=null&&"/".equals(ep.path(url));
        }
        // No URL comes from the page. Frames are disabled and the current main
        // document must have a recent user gesture before we ask for confirmation.
        @JavascriptInterface public void openTailscaleStore(){
            runOnUiThread(()->{
                if(!activeGuide()||openSheet!=null)return;
                page.evaluateJavascript("window===window.top && !document.hidden && navigator.userActivation?.isActive===true",tap->{
                    if(!"true".equals(tap)||!activeGuide()||openSheet!=null)return;
                    LinearLayout panel=column();
                    Dialog dialog=sheet(R.drawable.shield,"Open Google Play?",
                        "View Tailscale by Tailscale Inc. on Google Play. Choose Install there if you need it.",panel);
                    sheetAction(panel,dialog,"Open Google Play",true,()->{if(activeGuide())openPlayListing();});
                    sheetAction(panel,dialog,"Cancel",false,()->{});
                    dialog.show();
                });
            });
        }
        @JavascriptInterface public void screenshotPrivacy(boolean enabled){
            runOnUiThread(()->{
                // A callback from a previous computer must never unlock a new window.
                if(current!=client||client.closed||page!=web)return;
                String url=page.getUrl();
                screenshotPrivacy=enabled||url==null||!"/".equals(ep.path(url))||!vault.prefs.contains(client.pin);
                applyCapturePolicy();
            });
        }
        private boolean alertsEnabled(){
            return vault.prefs.getBoolean("alerts:"+ep.host,false)&&getSystemService(NotificationManager.class).areNotificationsEnabled();
        }
        // Runs independently of WebView timers, only for the current connection.
        // No background service, wake lock, or photos/prompts in the event feed.
        private void updatePolling(){
            alertTimer.removeCallbacksAndMessages(null);
            int epoch=++alertEpoch;
            cursor=-1;
            if(alertsEnabled())poll(epoch);
        }
        private void poll(int epoch){
            if(client!=current||epoch!=alertEpoch||!alertsEnabled())return;
            String request=cursor<0?"{\"op\":\"events\"}":"{\"op\":\"events\",\"since\":"+cursor+"}";
            pool.execute(()->{
                Endpoint.Reply reply;
                try{reply=client.post("/phone","application/json",request.getBytes(StandardCharsets.UTF_8));}
                catch(IOException e){reply=new Endpoint.Reply(0,"");}
                final Endpoint.Reply result=reply;
                runOnUiThread(()->{
                    if(client!=current||epoch!=alertEpoch||!alertsEnabled())return;
                    if(result.status==401||result.status==403)cursor=-1;
                    if(result.status==200)try{
                        JSONObject page=new JSONObject(result.body);
                        long next=page.getLong("cursor");
                        JSONArray events=page.getJSONArray("events");
                        if(cursor>=0&&events.length()<=64){
                            Set<String> alerts=new LinkedHashSet<>();
                            for(int i=0;i<events.length();i++){
                                JSONObject event=events.getJSONObject(i);
                                long id=event.getLong("id");
                                if(id<=cursor||id>next)continue;
                                String status=event.getString("status");
                                if("failed".equals(status))alerts.add("failure");
                                else if("completed".equals(status))alerts.add("chat".equals(event.optString("kind"))?"chat":"success");
                            }
                            for(String alert:alerts)postAlert(alert);
                        }
                        cursor=next;
                    }catch(org.json.JSONException ignored){}
                    if(epoch==alertEpoch)alertTimer.postDelayed(()->poll(epoch),result.status==200?(foreground?5000:12000):20000);
                });
            });
        }
        private void reportAlerts(boolean enable){
            vault.prefs.edit().putBoolean("alerts:"+ep.host,enable).apply();
            updatePolling();
            web.evaluateJavascript("window.studioNotificationStatus?.("+alertsEnabled()+")",null);
        }
        @JavascriptInterface public void notifications(String action){
            runOnUiThread(()->{
                if(client!=current||action==null)return;
                if("enable".equals(action)&&foreground){
                    if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                            !=android.content.pm.PackageManager.PERMISSION_GRANTED){
                        if(alertRequest!=null)return;
                        alertRequest=this;
                        requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},ALERTS);
                    }else reportAlerts(true);
                    return;
                }
                if("disable".equals(action)){reportAlerts(false);return;}
                if("status".equals(action)){
                    web.evaluateJavascript("window.studioNotificationStatus?.("+alertsEnabled()+")",null);return;
                }
            });
        }
        private void postAlert(String action){
            if(!alertsEnabled())return;
            String title,channel;int icon,id;
            switch(action){
                case "success":title="✓ Generation complete";channel="Completed jobs";icon=R.drawable.success;id=1;break;
                case "failure":title="✕ Request failed";channel="Failed requests";icon=R.drawable.failure;id=2;break;
                case "chat":title="New Chat reply";channel="Chat replies";icon=R.drawable.chat;id=3;break;
                default:return;
            }
            NotificationManager manager=getSystemService(NotificationManager.class);
            if(manager.getNotificationChannel(action)==null){
                NotificationChannel alerts=new NotificationChannel(action,channel,NotificationManager.IMPORTANCE_HIGH);
                Uri sound=Uri.parse("android.resource://"+getPackageName()+"/raw/studio_"+action);
                alerts.setSound(sound,new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
                manager.createNotificationChannel(alerts);
            }
            Intent open=new Intent(MainActivity.this,MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent tap=PendingIntent.getActivity(MainActivity.this,0,open,PendingIntent.FLAG_IMMUTABLE);
            Notification notice=new Notification.Builder(MainActivity.this,action).setSmallIcon(icon)
                .setColor(id==2?RED:LIME).setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true)
                .setContentIntent(tap).setContentTitle(title).setContentText("Open Studio Remote for details.").build();
            try{manager.notify(id,notice);}catch(SecurityException denied){reportAlerts(false);}
        }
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
        LinearLayout panel=column();
        Dialog dialog=sheet(R.drawable.save,file.compact?"Save phone copy?":"Save original?",
            size+" Files saved to "+library+" are visible outside Studio and may sync to your cloud backup.",panel);
        sheetAction(panel,dialog,"Save to "+library,true,()->{
            if(pending==item&&foreground)saveTo(item,null);
            else if(pending==item)pending=null;
        });
        sheetAction(panel,dialog,"Save to Files",false,()->{
            if(pending!=item)return;
            if(!foreground){pending=null;return;}
            try{
                Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(file.mime);i.putExtra(Intent.EXTRA_TITLE,file.name);
                startActivityForResult(i,SAVE);
            }catch(ActivityNotFoundException e){pending=null;message("Open your Files app to enable saving.");}
        });
        sheetAction(panel,dialog,"Cancel",false,()->pending=null);
        dialog.setOnCancelListener(d->pending=null);
        dialog.show();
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
    private void gallery(String filters,boolean multi){
        boolean images=filters.contains("image"),videos=filters.contains("video");
        String mime=videos&&images?null:(images?"image/*":"video/*");
        // The backported system picker is present on some Android 11 and 12 phones.
        if(Build.VERSION.SDK_INT>=33||Build.VERSION.SDK_INT>=30&&SdkExtensions.getExtensionVersion(30)>=2){
            try{
                Intent picker=new Intent(MediaStore.ACTION_PICK_IMAGES);
                if(mime!=null)picker.setType(mime);
                if(multi)picker.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX,Math.min(16,MediaStore.getPickImagesMaxLimit()));
                if(Build.VERSION.SDK_INT>=35){
                    picker.putExtra(MediaStore.EXTRA_PICK_IMAGES_ACCENT_COLOR,Color.pack(LIME));
                    if(multi)picker.putExtra(MediaStore.EXTRA_PICK_IMAGES_IN_ORDER,true);
                }
                startActivityForResult(picker,PICK);
                return;
            }catch(ActivityNotFoundException|IllegalArgumentException|SecurityException ignored){}
        }
        try{
            Intent picker=new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime==null?"*/*":mime).putExtra(Intent.EXTRA_ALLOW_MULTIPLE,multi);
            if(mime==null)picker.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/*","video/*"});
            startActivityForResult(picker,PICK);
        }catch(ActivityNotFoundException|SecurityException ignored){pick(PICK,filters,multi);}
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
        }catch(Exception e){message("Couldn’t open this source. Try another attachment option.");finishPick(null);}
    }
    private void finishPick(Uri[] files){
        if(capture!=null){
            revokeUriPermission(capture,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            capture=null;
        }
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
            if(capture!=null&&Captures.resolve(this,capture).length()>0){finishPick(new Uri[]{capture});return;}
        }
        ArrayList<Uri> files=new ArrayList<>();
        if(data!=null&&data.getClipData()!=null){
            ClipData clips=data.getClipData();
            for(int i=0;i<clips.getItemCount();i++)files.add(clips.getItemAt(i).getUri());
        }else if(data!=null&&data.getData()!=null)files.add(data.getData());
        for(Uri uri:files){
            if(uri==null||!"content".equals(uri.getScheme())||Captures.AUTHORITY.equals(uri.getAuthority())){
                message("Select a file from Photos or Files.");finishPick(null);return;
            }
        }
        finishPick(files.isEmpty()?null:files.toArray(new Uri[0]));
    }
}
