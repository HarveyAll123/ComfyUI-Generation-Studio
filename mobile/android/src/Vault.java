package studio.generation.remote;
import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;

/** Sessions are isolated by exact certificate and encrypted using the Android Keystore. */
final class Vault implements Endpoint.Storage {
    private static final String ALIAS="studio-remote-v1";
    final SharedPreferences prefs;
    Vault(Context c){prefs=c.getSharedPreferences("studio",Context.MODE_PRIVATE);}
    private SecretKey key()throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(store.containsAlias(ALIAS))return (SecretKey)store.getKey(ALIAS,null);
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
           .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    @Override public synchronized String session(String pin){
        try{
            String[] fields=prefs.getString(pin,"").split("\\.");
            if(fields.length!=2)return "";
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(fields[0],Base64.NO_WRAP)));
            c.updateAAD(pin.getBytes(StandardCharsets.UTF_8));
            return new String(c.doFinal(Base64.decode(fields[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
        }catch(Exception error){return "";}
    }
    @Override public synchronized void saveSession(String pin,String token){
        if(token.isEmpty()){prefs.edit().remove(pin).apply();return;}
        try{
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE,key());c.updateAAD(pin.getBytes(StandardCharsets.UTF_8));
            String data=Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+"."+Base64.encodeToString(
                c.doFinal(token.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
            prefs.edit().putString(pin,data).apply();
        }catch(Exception failure){throw new IllegalStateException("Cannot store pairing on this phone.");}
    }
}
