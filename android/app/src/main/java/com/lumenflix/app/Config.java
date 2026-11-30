package com.lumenflix.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * What the app remembers about your Lumenflix server.
 * The phone's key is encrypted with a key that lives in Android's Keystore (hardware-backed on most phones),
 * so the stored value is useless if the app's files are copied off the phone. The house password is never stored.
 */
final class Config {
    private static final String PREFS = "lumenflix";
    private static final String KEY_ALIAS = "lumenflix_device_key";

    String serverId = "", name = "Lumenflix", certFp = "";
    List<String> local = new ArrayList<>(), remote = new ArrayList<>();
    int httpsPort = 8443, httpPort = 8787;
    private String token = "";

    private final SharedPreferences prefs;

    Config(Context c) {
        prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        serverId = prefs.getString("id", "");
        name = prefs.getString("name", "Lumenflix");
        certFp = prefs.getString("cert", "");
        local = split(prefs.getString("local", ""));
        remote = split(prefs.getString("remote", ""));
        httpsPort = prefs.getInt("hp", 8443);
        httpPort = prefs.getInt("p", 8787);
        try { token = decrypt(prefs.getString("token", "")); } catch (Exception e) { token = ""; }
    }

    boolean paired() { return !serverId.isEmpty() && !token.isEmpty(); }
    String token() { return token; }

    void setToken(String t) { token = t == null ? "" : t; }

    void save() {
        String enc;
        try { enc = encrypt(token); } catch (Exception e) { enc = ""; }
        prefs.edit()
            .putString("id", serverId).putString("name", name).putString("cert", certFp)
            .putString("local", String.join(",", local)).putString("remote", String.join(",", remote))
            .putInt("hp", httpsPort).putInt("p", httpPort).putString("token", enc)
            .apply();
    }

    void clear() {
        prefs.edit().clear().apply();
        serverId = ""; name = "Lumenflix"; certFp = ""; token = "";
        local = new ArrayList<>(); remote = new ArrayList<>();
        httpsPort = 8443; httpPort = 8787;
    }

    /** Merge addresses the server reports, keeping the order (newest first) and only sane values. */
    void mergeAddresses(List<String> newLocal, List<String> newRemote) {
        List<String> l = new ArrayList<>();
        for (String s : newLocal) if (Net.isPrivateIp(s) && !l.contains(s)) l.add(s);
        for (String s : local) if (!l.contains(s)) l.add(s);
        List<String> r = new ArrayList<>();
        for (String s : newRemote) if (s.startsWith("https://") && !r.contains(s)) r.add(s);
        for (String s : remote) if (!r.contains(s)) r.add(s);
        local = l.subList(0, Math.min(l.size(), 6));
        remote = r.subList(0, Math.min(r.size(), 6));
    }

    static List<String> split(String s) {
        List<String> out = new ArrayList<>();
        if (s == null || s.isEmpty()) return out;
        for (String x : Arrays.asList(s.split(","))) if (!x.trim().isEmpty()) out.add(x.trim());
        return out;
    }

    // ---------- Android Keystore (AES-GCM) ----------
    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            kg.generateKey();
        }
        return (SecretKey) ks.getKey(KEY_ALIAS, null);
    }

    private static String encrypt(String plain) throws Exception {
        if (plain == null || plain.isEmpty()) return "";
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    private static String decrypt(String stored) throws Exception {
        if (stored == null || !stored.contains(":")) return "";
        String[] p = stored.split(":", 2);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
        return new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }
}
