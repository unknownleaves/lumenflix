package com.lumenflix.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;

/**
 * Keeps the app up to date by itself, from the app's own GitHub releases.
 *
 * Safety: the release list and the file come only from GitHub over https (the phone's own trusted certificates),
 * the file must match the SHA-256 published with it, it must be this same app with a higher version, and it must be
 * signed with exactly the same key as the app already on the phone. Android checks that key again when it installs,
 * and always asks you to confirm.
 */
final class Updater {
    private static final String RELEASES = "https://api.github.com/repos/unknownleaves/lumenflix/releases/latest";
    private static final String ACTION = "com.lumenflix.app.UPDATE_STATUS";
    private static final long CHECK_EVERY = 6 * 3600_000L;
    private static final long MAX_APK = 80L * 1024 * 1024;

    private final Activity act;
    private final Handler ui;
    private final ExecutorService bg;
    private final SharedPreferences sp;
    private boolean busy;
    private AlertDialog progress;
    private Runnable afterPermission;   // retried when you come back from "Install unknown apps"
    private BroadcastReceiver receiver;

    Updater(Activity act, Handler ui, ExecutorService bg) {
        this.act = act; this.ui = ui; this.bg = bg;
        this.sp = act.getSharedPreferences("lumenflix_update", Context.MODE_PRIVATE);
    }

    static final class Release { int code; String name, apkUrl, shaUrl; }

    /** At most every 6 hours, quietly; shows a prompt only if there's something newer you haven't put off today. */
    void checkQuietly() {
        long last = sp.getLong("checkedAt", 0);
        if (System.currentTimeMillis() - last < CHECK_EVERY) return;
        check(false);
    }

    /** manual: also says "you're up to date" or why it couldn't check. */
    void check(boolean manual) {
        if (busy) return;
        busy = true;
        if (manual) showProgress("Checking for updates…");
        bg.execute(() -> {
            Release r = null; String err = null;
            try { r = latest(); } catch (Exception e) { err = e.getMessage(); }
            sp.edit().putLong("checkedAt", System.currentTimeMillis()).apply();
            final Release fr = r; final String ferr = err;
            ui.post(() -> {
                busy = false; hideProgress();
                if (act.isFinishing()) return;
                if (fr == null) { if (manual) info("Couldn’t check for updates", ferr == null ? "Try again later." : ferr); return; }
                if (fr.code <= BuildConfig.VERSION_CODE) { if (manual) info("You’re up to date", "Lumenflix " + BuildConfig.VERSION_NAME + " is the newest version."); return; }
                long laterUntil = sp.getLong("later_" + fr.code, 0);
                if (!manual && System.currentTimeMillis() < laterUntil) return;
                new AlertDialog.Builder(act)
                    .setTitle("Update Lumenflix?")
                    .setMessage("Version " + fr.name + " is ready (you have " + BuildConfig.VERSION_NAME + "). It downloads from Lumenflix’s own GitHub page, is checked, and installs over this app. You keep your sign-in and settings.")
                    .setPositiveButton("Update now", (d, w) -> download(fr))
                    .setNegativeButton("Later", (d, w) -> sp.edit().putLong("later_" + fr.code, System.currentTimeMillis() + 24 * 3600_000L).apply())
                    .show();
            });
        });
    }

    private Release latest() throws Exception {
        JSONObject j = new JSONObject(new String(get(RELEASES, 256 * 1024, "application/vnd.github+json"), "UTF-8"));
        String tag = j.optString("tag_name");
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("^app-v1\\.(\\d{1,7})$").matcher(tag);
        if (!m.matches()) throw new Exception("The newest release isn’t an app release (" + tag + ").");
        Release r = new Release();
        r.code = Integer.parseInt(m.group(1)); r.name = "1." + r.code;
        JSONArray a = j.optJSONArray("assets");
        for (int i = 0; a != null && i < a.length(); i++) {
            JSONObject x = a.getJSONObject(i);
            String n = x.optString("name"), u = x.optString("browser_download_url");
            if (!u.startsWith("https://github.com/unknownleaves/lumenflix/releases/download/")) continue;
            if ("Lumenflix.apk".equals(n)) r.apkUrl = u;
            if ("Lumenflix.apk.sha256".equals(n)) r.shaUrl = u;
        }
        if (r.apkUrl == null || r.shaUrl == null) throw new Exception("The release is missing its files.");
        return r;
    }

    // Only GitHub and its download servers, https only, a few redirects at most.
    private static boolean trustedHost(URL u) {
        String h = u.getHost().toLowerCase(Locale.US);
        return "https".equals(u.getProtocol()) && (h.equals("github.com") || h.equals("api.github.com") || h.endsWith(".githubusercontent.com"));
    }

    private HttpURLConnection open(String url, String accept) throws Exception {
        URL u = new URL(url);
        for (int hop = 0; hop < 5; hop++) {
            if (!trustedHost(u)) throw new Exception("Refused a download from " + u.getHost());
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000); c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "LumenflixApp/" + BuildConfig.VERSION_NAME);
            if (accept != null) c.setRequestProperty("Accept", accept);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) { u = new URL(u, c.getHeaderField("Location")); c.disconnect(); continue; }
            if (code != 200) { c.disconnect(); throw new Exception("GitHub answered " + code + "."); }
            return c;
        }
        throw new Exception("Too many redirects.");
    }

    private byte[] get(String url, int max, String accept) throws Exception {
        HttpURLConnection c = open(url, accept);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[16384]; int n;
            while ((n = in.read(b)) > 0) { out.write(b, 0, n); if (out.size() > max) throw new Exception("Answer too large."); }
            return out.toByteArray();
        } finally { c.disconnect(); }
    }

    private void download(Release r) {
        if (busy) return;
        busy = true;
        showProgress("Downloading Lumenflix " + r.name + "…");
        bg.execute(() -> {
            File dir = new File(act.getCacheDir(), "update"); dir.mkdirs();
            File[] old = dir.listFiles(); if (old != null) for (File f : old) f.delete();
            File apk = new File(dir, "Lumenflix-" + r.code + ".apk");
            String err = null;
            try {
                String want = new String(get(r.shaUrl, 4096, null), "UTF-8").trim().split("\\s+")[0].toLowerCase(Locale.US);
                if (!want.matches("[0-9a-f]{64}")) throw new Exception("The release’s checksum is unreadable.");
                HttpURLConnection c = open(r.apkUrl, "application/octet-stream");
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                long total = 0, size = c.getContentLengthLong(); int lastPct = -1;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    byte[] b = new byte[65536]; int n;
                    while ((n = in.read(b)) > 0) {
                        total += n; if (total > MAX_APK) throw new Exception("The download is larger than an app should be.");
                        out.write(b, 0, n); sha.update(b, 0, n);
                        if (size > 0) { int pct = (int) (total * 100 / size); if (pct != lastPct && pct % 5 == 0) { lastPct = pct; ui.post(() -> showProgress("Downloading Lumenflix " + r.name + "… " + pct + "%")); } }
                    }
                } finally { c.disconnect(); }
                if (!hex(sha.digest()).equals(want)) throw new Exception("The download didn’t match its published checksum, so it was thrown away.");
                verifyPackage(apk, r.code);
            } catch (Exception e) { err = e.getMessage(); apk.delete(); }
            final String ferr = err;
            ui.post(() -> {
                busy = false; hideProgress();
                if (ferr != null) { info("Update stopped", ferr); return; }
                install(apk);
            });
        });
    }

    /** Same app, newer version, same signing key as the copy on this phone. */
    @SuppressWarnings("deprecation")
    private void verifyPackage(File apk, int code) throws Exception {
        PackageManager pm = act.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo neu = pm.getPackageArchiveInfo(apk.getPath(), flags);
        PackageInfo mine = pm.getPackageInfo(act.getPackageName(), flags);
        if (neu == null) throw new Exception("The download isn’t a readable app.");
        if (!act.getPackageName().equals(neu.packageName)) throw new Exception("The download is a different app.");
        long nv = Build.VERSION.SDK_INT >= 28 ? neu.getLongVersionCode() : neu.versionCode;
        if (nv < code || nv <= BuildConfig.VERSION_CODE) throw new Exception("The download isn’t newer than this app.");
        Set<String> a = certs(neu), b = certs(mine);
        // Android 8 can't read the key of a downloaded app; there Android's own install-time key check is the guard.
        if (a.isEmpty() && Build.VERSION.SDK_INT < 28) return;
        if (a.isEmpty() || !a.equals(b)) throw new Exception("The download isn’t signed by Lumenflix’s key, so it was thrown away.");
    }

    @SuppressWarnings("deprecation")
    private static Set<String> certs(PackageInfo p) throws Exception {
        Signature[] s;
        if (Build.VERSION.SDK_INT >= 28) {
            if (p.signingInfo == null) return new HashSet<>();
            s = p.signingInfo.hasMultipleSigners() ? p.signingInfo.getApkContentsSigners() : p.signingInfo.getSigningCertificateHistory();
        } else s = p.signatures;
        Set<String> out = new HashSet<>();
        if (s != null) for (Signature x : s) out.add(hex(MessageDigest.getInstance("SHA-256").digest(x.toByteArray())));
        return out;
    }

    private void install(File apk) {
        if (Build.VERSION.SDK_INT >= 26 && !act.getPackageManager().canRequestPackageInstalls()) {
            afterPermission = () -> install(apk);
            new AlertDialog.Builder(act)
                .setTitle("Allow Lumenflix to install its updates")
                .setMessage("Android needs your OK once. On the next screen, turn on “Allow from this source”, then come back.")
                .setPositiveButton("Open setting", (d, w) -> {
                    try { act.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.getPackageName()))); }
                    catch (Exception e) { info("Couldn’t open the setting", "Open Settings › Apps › Lumenflix › Install unknown apps."); }
                })
                .setNegativeButton("Cancel", (d, w) -> afterPermission = null)
                .show();
            return;
        }
        try {
            PackageInstaller pi = act.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(act.getPackageName());
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
            int id = pi.createSession(params);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("Lumenflix.apk", 0, apk.length())) {
                    byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) out.write(b, 0, n);
                    s.fsync(out);
                }
                listen();
                Intent i = new Intent(ACTION).setPackage(act.getPackageName());
                int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                s.commit(PendingIntent.getBroadcast(act, id, i, fl).getIntentSender());
            }
            showProgress("Installing…");
        } catch (Exception e) { hideProgress(); info("Couldn’t install the update", e.getMessage()); }
    }

    private void listen() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent intent) {
                int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirm != null) { confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); try { act.startActivity(confirm); } catch (Exception ignored) {} }
                    return;
                }
                hideProgress();
                if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_FAILURE_ABORTED) {
                    String m = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    info("The update didn’t install", m == null ? "Android stopped it (code " + status + ")." : m);
                }
                // On success Android restarts the app with the new version.
            }
        };
        IntentFilter f = new IntentFilter(ACTION);
        if (Build.VERSION.SDK_INT >= 33) act.registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
        else act.registerReceiver(receiver, f);
    }

    /** Call from onResume: carries on after you allowed installing updates. */
    void resumed() {
        if (afterPermission != null && Build.VERSION.SDK_INT >= 26 && act.getPackageManager().canRequestPackageInstalls()) {
            Runnable r = afterPermission; afterPermission = null; r.run();
        }
    }

    void destroy() {
        if (receiver != null) try { act.unregisterReceiver(receiver); } catch (Exception ignored) {}
        receiver = null; hideProgress();
    }

    private void showProgress(String msg) {
        if (act.isFinishing()) return;
        if (progress == null) progress = new AlertDialog.Builder(act).setMessage(msg).setCancelable(false).create();
        progress.setMessage(msg);
        if (!progress.isShowing()) progress.show();
    }
    private void hideProgress() { if (progress != null && progress.isShowing()) try { progress.dismiss(); } catch (Exception ignored) {} }
    private void info(String title, String msg) { if (!act.isFinishing()) new AlertDialog.Builder(act).setTitle(title).setMessage(msg).setPositiveButton("OK", null).show(); }

    private static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format(Locale.US, "%02x", x)); return s.toString(); }
}
