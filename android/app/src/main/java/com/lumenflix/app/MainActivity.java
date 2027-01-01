package com.lumenflix.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final int BG = Color.parseColor("#0C0C0E"), ACCENT = Color.parseColor("#F5B544"),
        TEXT = Color.parseColor("#F2F2F2"), MUTED = Color.parseColor("#9A9AA2"), FIELD = Color.parseColor("#1C1C21");

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newCachedThreadPool();
    private Updater updater;
    private Config cfg;
    private FrameLayout root;
    private WebView web;
    private String base = "";          // where Lumenflix is being reached right now
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenDone;
    private ConnectivityManager.NetworkCallback netCb;
    private boolean connecting;
    private String relayHost = null;   // while signing in through a relay's own page (e.g. UGREEN's), its host
    private Runnable relayDone;
    private int relayTries;
    private String relayFirst;      // the Lumenflix page to go back to once you're signed in to UGREEN
    private int portalReturns;
    private int portalWatch;        // only the newest watcher keeps running      // how many times we went back after a UGREEN sign-in (stops a loop)
    private String lastAddress = "";
    private TextView relayBar;
    private String relayPageInfo = "";
    private boolean relayError;
    private String appUA = "";

    /** UGREEN's own sign-in page only accepts computers: look like desktop Chrome there (and allow pinch-zoom), phone mode again afterwards. */
    // The PC identity used with UGREEN. It still ends in "LumenflixApp/…" so Lumenflix's pages know they're in the app.
    private String pcUA() {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("Chrome/([0-9.]+)").matcher(appUA);
        String ver = m.find() ? m.group(1) : "131.0.0.0";
        return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" + ver + " Safari/537.36 LumenflixApp/" + BuildConfig.VERSION_NAME;
    }
    private void desktopMode(boolean on) {
        if (web == null) return;
        WebSettings s = web.getSettings();
        if (on) {
            s.setUserAgentString(pcUA());
            s.setUseWideViewPort(true); s.setLoadWithOverviewMode(true);
            s.setSupportZoom(true); s.setBuiltInZoomControls(true); s.setDisplayZoomControls(false);
        } else {
            if (!appUA.isEmpty()) s.setUserAgentString(appUA);
            s.setUseWideViewPort(false); s.setLoadWithOverviewMode(false);
            s.setSupportZoom(false); s.setBuiltInZoomControls(false);
        }
        if (webCall != null) webCall.setUserAgent(on ? pcUA() : null);
    }
    private final List<String> relayLog = new ArrayList<>();   // what the link did, shown when it won't let us in

    private void relayEvent(String e) {
        if (relayHost == null) return;
        if (relayLog.size() >= 8) relayLog.remove(0);
        relayLog.add(e);
    }

    private static String brief(Uri u) {
        if (u == null) return "?";
        String p = u.getPath() == null ? "" : u.getPath();
        return u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "") + (p.length() > 24 ? p.substring(0, 24) + "…" : p) + (u.getQuery() != null ? "?…" : "");
    }
    private long lastFailover;
    private WebCall webCall;

    // ---------------------------------------------------------------- lifecycle
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        cfg = new Config(this);
        webCall = new WebCall(this, ui);
        updater = new Updater(this, ui, bg);
        ui.postDelayed(() -> updater.checkQuietly(), 6000);   // looks for a newer app now and then; asks before installing
        try { Net.userAgent = WebSettings.getDefaultUserAgent(this) + " LumenflixApp/" + BuildConfig.VERSION_NAME; } catch (Exception ignored) {}
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (fullscreenView != null) { v.setPadding(0, 0, 0, 0); return insets; }
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        setContentView(root);
        watchNetwork();
        Uri link = getIntent() == null ? null : getIntent().getData();
        if (link != null && "lumenflix".equals(link.getScheme())) confirmLink(link);
        else if (isUgreenLink(link)) openFromUgreen(link);
        else if (cfg.paired()) connect(null);
        else findServer();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri link = intent.getData();
        if (link != null && "lumenflix".equals(link.getScheme())) confirmLink(link);
        else if (isUgreenLink(link)) openFromUgreen(link);
    }

    // ---------------------------------------------------------------- opened from the UGREEN app (Docker › Quick access)
    /** app-8443-touchspace.us14.ugdocker.link → https://touchspace.us14.ug.link/ (the NAS's own UGREEN sign-in). */
    static String ugreenPortal(String host) {
        if (host == null) return null;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("^app-\\d+-([a-z0-9-]+\\.[a-z0-9-]+)\\.ugdocker\\.link$").matcher(host.toLowerCase(java.util.Locale.US));
        return m.matches() ? "https://" + m.group(1) + ".ug.link/" : null;
    }

    static boolean isUgreenLink(Uri u) {
        return u != null && "https".equals(u.getScheme()) && u.getHost() != null && u.getHost().toLowerCase(java.util.Locale.US).endsWith(".ugdocker.link");
    }

    /**
     * The UGREEN app hands its link over with your UGREEN sign-in. Open it here so this app's browser keeps that sign-in,
     * remember the address as your away-from-home route, then carry on (or ask for your Lumenflix password the first time).
     */
    private void openFromUgreen(Uri u) {
        final String origin = "https://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
        relayTries = 0;
        relayLogin(origin, u.toString(), () -> {
            if (cfg.paired()) {
                List<String> r = new ArrayList<>(); r.add(origin);
                cfg.mergeAddresses(new ArrayList<>(), r); cfg.save();
                connect(null);
            } else { lastAddress = origin; manualScreen(null); }
        });
    }

    private void openLinkSettings() {
        try {
            Intent i = Build.VERSION.SDK_INT >= 31
                ? new Intent(android.provider.Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, Uri.parse("package:" + getPackageName()))
                : new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception e) { Toast.makeText(this, "Open Settings › Apps › Lumenflix › Set as default", Toast.LENGTH_LONG).show(); }
    }

    private void addUgreenHelp(LinearLayout box) {
        TextView t = body("Away from home with a UGREEN link? Let Lumenflix open UGREEN links, then open Lumenflix from the UGREEN app (Docker › Lumenflix › Quick access). UGREEN only lets in visitors coming from its app.");
        t.setTextSize(14);
        box.addView(t);
        Button b = button("Let UGREEN links open in Lumenflix", false);
        b.setOnClickListener(v -> openLinkSettings());
        box.addView(b);
    }

    @Override protected void onPause() { super.onPause(); if (web != null) web.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); if (updater != null) updater.resumed(); }

    @Override protected void onDestroy() {
        if (netCb != null) try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(netCb); } catch (Exception ignored) {}
        if (web != null) web.destroy();
        webCall.destroy();
        updater.destroy();
        bg.shutdownNow();
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (fullscreenView != null) { exitFullscreen(); return; }
        if (web != null && web.getParent() != null && web.canGoBack()) { web.goBack(); return; }
        super.onBackPressed();
    }

    // ---------------------------------------------------------------- first-time setup screens
    private void findServer() {
        showWait("Looking for Lumenflix on your Wi-Fi…");
        bg.execute(() -> {
            Discovery.Found f = Discovery.scan(this, cfg.local, 8787, null);
            ui.post(() -> { if (f != null) passwordScreen(f, null); else notFoundScreen(); });
        });
    }

    private void passwordScreen(Discovery.Found f, String error) {
        LinearLayout box = panel();
        box.addView(title("Found " + f.name));
        box.addView(body("On your Wi-Fi at " + f.ip + ". Type your Lumenflix password once and this phone stays signed in — at home and away."));
        EditText pw = field("Lumenflix password", true);
        box.addView(withEye(pw));
        if (error != null) box.addView(errorText(error));
        Button go = button("Sign in", true);
        Runnable submit = () -> {
            String p = pw.getText().toString();
            if (p.isEmpty()) { pw.setError("Type your password"); return; }
            pairLocal(f, p);
        };
        go.setOnClickListener(v -> submit.run());
        pw.setOnEditorActionListener((v, a, e) -> { if (a == EditorInfo.IME_ACTION_GO || a == EditorInfo.IME_ACTION_DONE) { submit.run(); return true; } return false; });
        box.addView(go);
        Button other = button("Use a different address", false);
        other.setOnClickListener(v -> manualScreen(null));
        box.addView(other);
        show(box);
        pw.requestFocus();
    }

    private void notFoundScreen() {
        LinearLayout box = panel();
        box.addView(title("Lumenflix wasn’t found"));
        box.addView(body(Discovery.onHomeNetwork(this)
            ? "Make sure this phone is on your home Wi-Fi and Lumenflix is running on your NAS, then try again."
            : "This phone isn’t on Wi-Fi. Connect to your home Wi-Fi and try again."));
        if (!Discovery.lastSearched.isEmpty()) { TextView t = body("Searched: " + Discovery.lastSearched); t.setTextSize(13); box.addView(t); }
        box.addView(body("Quickest fix: tap “Type the address instead” and enter your Lumenflix link (the one you use in the browser) and your password."));
        box.addView(body("Away from home? Open Lumenflix in this phone’s web browser, go to Settings and tap “Connect the app on this phone”. That signs the app in without typing anything."));
        Button again = button("Try again", true);
        again.setOnClickListener(v -> findServer());
        box.addView(again);
        addUgreenHelp(box);
        Button manual = button("Type the address instead", false);
        manual.setOnClickListener(v -> manualScreen(null));
        box.addView(manual);
        show(box);
    }

    private void manualScreen(String error) {
        relayTries = 0;
        LinearLayout box = panel();
        box.addView(title("Sign in with an address"));
        box.addView(body("Your NAS’s home address (192.168.…), its Tailscale address (100.…), or the https link you use in the browser."));
        EditText addr = field("Address", false);
        addr.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addr.setText(lastAddress);
        box.addView(addr);
        EditText pw = field("Lumenflix password", true);
        box.addView(withEye(pw));
        if (error != null) box.addView(errorText(error));
        Button go = button("Sign in", true);
        go.setOnClickListener(v -> {
            String a = addr.getText().toString().trim(), p = pw.getText().toString();
            if (a.isEmpty()) { addr.setError("Type the address"); return; }
            if (p.isEmpty()) { pw.setError("Type your password"); return; }
            lastAddress = a;
            pairManual(a, p);
        });
        box.addView(go);
        Button back = button("Search my Wi-Fi again", false);
        back.setOnClickListener(v -> findServer());
        box.addView(back);
        show(box);
    }

    private void offlineScreen(String why) {
        LinearLayout box = panel();
        box.addView(title("Can’t reach " + cfg.name));
        box.addView(body(why));
        Button again = button("Try again", true);
        again.setOnClickListener(v -> connect(null));
        box.addView(again);
        Button out = button("Sign out of this app", false);
        out.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("Sign this phone out of Lumenflix? You’ll need your password to sign in again.")
            .setPositiveButton("Sign out", (d, w) -> { forget(); findServer(); }).setNegativeButton("Cancel", null).show());
        box.addView(out);
        Button upd = button("Check for app updates", false);
        upd.setOnClickListener(v -> updater.check(true));
        box.addView(upd);
        show(box);
    }

    /** Home addresses: direct. Remote links: through the in-app browser, which relay services accept. Background thread only. */
    private Net.Resp call(String method, String url, JSONObject body, String token, String pin, int timeoutMs) throws java.io.IOException {
        if (Net.isHomeUrl(url)) return "GET".equals(method) ? Net.get(url, token, pin, timeoutMs) : Net.post(url, body, token, pin, timeoutMs);
        if (!url.startsWith("https://")) throw new java.io.IOException("Refusing an unsafe address");
        if (isUgreenLink(Uri.parse(url))) { final String ua = pcUA(); ui.post(() -> webCall.setUserAgent(ua)); }   // same identity UGREEN signed in
        return webCall.call(method, url, body, token, timeoutMs + 4000);
    }

    // ---------------------------------------------------------------- pairing
    private void pairLocal(Discovery.Found f, String password) {
        showWait("Signing in…");
        bg.execute(() -> {
            String url = f.https > 0 ? "https://" + f.ip + ":" + f.https : "http://" + f.ip + ":" + f.http;
            JSONObject req = new JSONObject();
            try { req.put("password", password); req.put("device", deviceName()); } catch (Exception ignored) {}
            try {
                Net.Resp r = Net.post(url + "/api/app/pair", req, null, null, 8000);
                String err = finishPairing(r, f.id, f.ip, url);
                ui.post(() -> { if (err == null) connect(null); else passwordScreen(f, err); });
            } catch (Exception e) { ui.post(() -> passwordScreen(f, "Couldn’t connect: " + e.getMessage())); }
        });
    }

    private void pairManual(String address, String password) {
        showWait("Signing in…");
        bg.execute(() -> {
            String err;
            try {
                String a = address.replaceAll("/+$", "");
                String url, ip = null; String id;
                if (Net.isPrivateIp(a.replaceFirst("^https?://", "").replaceFirst(":.*$", ""))) {
                    ip = a.replaceFirst("^https?://", "").replaceFirst(":.*$", "");
                    Discovery.Found f = Discovery.hello(ip, 8787, null);
                    if (f == null) throw new Exception("No Lumenflix server answered at " + ip);
                    id = f.id;
                    url = f.https > 0 ? "https://" + ip + ":" + f.https : "http://" + ip + ":" + f.http;
                } else {
                    if (a.startsWith("http://")) throw new Exception("Use the https:// address for signing in from outside your home");
                    url = a.startsWith("https://") ? a : "https://" + a;
                    Net.Resp h = call("GET", url + "/api/hello", null, null, null, 8000);
                    JSONObject j = h.json();
                    if (h.code != 200 || !"lumenflix".equals(j.optString("app"))) {
                        if (h.needsBrowser() && relayTries < 2) {
                            // The link's own service wants a browser first: show it, then carry on by ourselves.
                            relayTries++;
                            final String fu = url;
                            ui.post(() -> relayLogin(fu, () -> pairManual(address, password)));
                            return;
                        }
                        throw new Exception("That address " + h.describe() + ", not Lumenflix. Check the address, or open it in your browser to see what it shows.");
                    }
                    id = j.optString("id");
                }
                JSONObject req = new JSONObject();
                req.put("password", password); req.put("device", deviceName());
                Net.Resp r = call("POST", url + "/api/app/pair", req, null, null, 10000);
                err = finishPairing(r, id, ip, url);
            } catch (Exception e) { err = e.getMessage() == null ? "Couldn’t connect" : e.getMessage(); }
            final String fe = err;
            ui.post(() -> { if (fe == null) connect(null); else manualScreen(fe); });
        });
    }

    /** A lumenflix://pair link from Settings. Always confirm first, so a link from someone else can't silently swap your server. */
    private void confirmLink(Uri link) {
        if (!"pair".equals(link.getHost())) return;
        String id = link.getQueryParameter("id"), code = link.getQueryParameter("code");
        if (id == null || code == null || !code.matches("[A-Za-z0-9_-]{6,64}")) { Toast.makeText(this, "That link isn’t a Lumenflix link", Toast.LENGTH_LONG).show(); return; }
        List<String> l = new ArrayList<>(), r = new ArrayList<>();
        for (String s : Config.split(link.getQueryParameter("l"))) if (Net.isPrivateIp(s)) l.add(s);
        for (String s : Config.split(link.getQueryParameter("r"))) if (s.startsWith("https://") && Uri.parse(s).getHost() != null) r.add(s);
        String where = !r.isEmpty() ? Uri.parse(r.get(0)).getHost() : !l.isEmpty() ? l.get(0) : "";
        if (where.isEmpty()) return;
        String msg = cfg.paired() && !id.equals(cfg.serverId)
            ? "This link is for a different Lumenflix server (" + where + "). Switch this app to it? Only do this if you made the link yourself."
            : "Connect this app to Lumenflix at " + where + "?";
        new AlertDialog.Builder(this).setTitle("Lumenflix").setMessage(msg)
            .setPositiveButton("Connect", (d, w) -> pairLink(id, code, l, r, parseInt(link.getQueryParameter("hp"), 8443), parseInt(link.getQueryParameter("p"), 8787)))
            .setNegativeButton("Cancel", null).show();
    }

    private void pairLink(String id, String code, List<String> local, List<String> remote, int hp, int p) {
        showWait("Connecting…");
        bg.execute(() -> {
            String err = "Couldn’t reach your server. Make sure the link is less than 10 minutes old.";
            List<String[]> tries = new ArrayList<>();   // {url, ip}
            for (String ip : local) { Discovery.Found f = Discovery.hello(ip, p, id); if (f != null) tries.add(new String[]{ f.https > 0 ? "https://" + ip + ":" + f.https : "http://" + ip + ":" + f.http, ip }); }
            for (String u : remote) tries.add(new String[]{ u.replaceAll("/+$", ""), null });
            for (String[] t : tries) {
                try {
                    JSONObject req = new JSONObject(); req.put("code", code); req.put("device", deviceName());
                    Net.Resp r = call("POST", t[0] + "/api/app/pair", req, null, null, 10000);
                    err = finishPairing(r, id, t[1], t[0]);
                    if (err == null || r.code == 401 || r.code == 429) break;
                } catch (Exception e) { /* try the next address */ }
            }
            final String fe = err;
            ui.post(() -> {
                if (fe == null) connect(null);
                else { Toast.makeText(this, fe, Toast.LENGTH_LONG).show(); if (cfg.paired()) connect(null); else notFoundScreen(); }
            });
        });
    }

    /** Check the server's answer and remember it. Returns an error message, or null when signed in. */
    private String finishPairing(Net.Resp r, String expectId, String ip, String url) {
        JSONObject j = r.json();
        if (r.code != 200) return j.optString("error", "Sign-in failed (" + r.code + ")");
        String token = j.optString("token");
        if (token.isEmpty()) return "The server didn’t answer properly";
        if (expectId != null && !expectId.isEmpty() && !expectId.equals(j.optString("id"))) return "That isn’t the same Lumenflix server";
        String cert = j.optString("cert");
        // On a home address the certificate we actually saw must be the one the server says it has.
        if (ip != null && url.startsWith("https://") && !cert.isEmpty() && !cert.equals(r.certFp)) return "Security check failed: the connection wasn’t private. Try again on your own Wi-Fi.";
        if (!j.optString("id").equals(cfg.serverId)) cfg.clear();
        cfg.serverId = j.optString("id");
        cfg.name = j.optString("name", "Lumenflix");
        if (cfg.name.isEmpty()) cfg.name = "Lumenflix";
        cfg.certFp = cert.isEmpty() ? r.certFp : cert;
        cfg.httpsPort = j.optInt("https", cfg.httpsPort);
        cfg.httpPort = j.optInt("http", cfg.httpPort);
        cfg.setToken(token);
        readAddresses(j, ip, url);
        cfg.save();
        return null;
    }

    private void readAddresses(JSONObject j, String ip, String url) {
        List<String> l = new ArrayList<>(), r = new ArrayList<>();
        if (ip != null) l.add(ip); else if (url != null && url.startsWith("https://")) r.add(url);
        JSONObject a = j.optJSONObject("addresses");
        if (a != null) {
            JSONArray la = a.optJSONArray("local"), ra = a.optJSONArray("remote");
            for (int i = 0; la != null && i < la.length(); i++) l.add(la.optString(i));
            for (int i = 0; ra != null && i < ra.length(); i++) r.add(ra.optString(i));
        }
        cfg.mergeAddresses(l, r);
    }

    // ---------------------------------------------------------------- connecting (home address when on Wi-Fi, otherwise your remote link)
    private void connect(String path) {
        if (connecting) return;
        connecting = true;
        if (web == null || web.getParent() == null) showWait("Opening " + cfg.name + "…");
        bg.execute(() -> {
            String found = null, why = "Check that this phone is online and your NAS is on.", relay = null;
            boolean signedOut = false;
            List<String> tries = new ArrayList<>();
            for (String ip : cfg.local) {   // home Wi-Fi, or Tailscale from anywhere (each try takes under a second)
                Discovery.Found f = Discovery.hello(ip, cfg.httpPort, cfg.serverId);
                if (f != null) tries.add(f.https > 0 ? "https://" + ip + ":" + f.https : "http://" + ip + ":" + f.http);
            }
            for (String u : cfg.remote) tries.add(u.replaceAll("/+$", ""));
            if (tries.isEmpty()) why = "Your NAS didn’t answer at home" + (cfg.remote.isEmpty() ? "" : " or through your remote link") + ". If you’re away, check that Tailscale is on (if you use it) and your NAS is running.";
            for (String u : tries) {
                try {
                    Net.Resp r = call("GET", u + "/api/app/info", null, cfg.token(), cfg.certFp, 8000);
                    if (r.code == 200) {
                        JSONObject j = r.json();
                        if (!cfg.serverId.equals(j.optString("id"))) continue;
                        if (j.has("inApp") && !j.optBoolean("inApp")) { signedOut = true; break; }   // the server no longer knows this phone
                        // A certificate change is only accepted when we heard it over a fully trusted (public https) connection.
                        String cert = j.optString("cert");
                        if (!cert.isEmpty() && !Net.isHomeUrl(u) && u.startsWith("https://")) cfg.certFp = cert;
                        readAddresses(j, null, null);
                        cfg.save();
                        found = u; break;
                    }
                    if (r.code == 401 && r.askedPassword) { signedOut = true; break; }
                    if (r.needsBrowser() && relay == null) relay = u;   // the link's own service wants a browser sign-in first   // only the house-password prompt means "signed out"
                } catch (Exception e) { /* next address */ }
            }
            final String fu = found; final boolean out = signedOut; final String fw = why, fr = relay;
            ui.post(() -> {
                connecting = false;
                if (fu != null) { relayTries = 0; openWeb(fu, path); }
                else if (fr != null && relayTries < 2) { relayTries++; relayLogin(fr, () -> connect(path)); }
                else if (out) { forget(); Toast.makeText(this, "This phone was signed out of Lumenflix. Sign in again.", Toast.LENGTH_LONG).show(); findServer(); }
                else offlineScreen(fw);
            });
        });
    }

    private void forget() {
        cfg.clear();
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        if (web != null) { web.clearCache(true); web.clearHistory(); web.loadUrl("about:blank"); }
        base = "";
    }

    // ---------------------------------------------------------------- signing in through a relay's own page
    /** Shows the link in the app's browser so its service (for example UGREEN's) can do its own sign-in; when Lumenflix answers, carry on. */
    private void relayLogin(String url, Runnable done) { relayLogin(url, url + "/", done); }

    private void relayLogin(String url, String firstPage, Runnable done) {
        relayHost = Net.hostOf(url);
        relayDone = done;
        relayFirst = firstPage;
        portalReturns = 0;
        if (web == null) web = makeWebView();
        if (isUgreenLink(Uri.parse(url))) desktopMode(true);   // UGREEN signs in PCs only; use the same identity from the start
        base = "";
        if (web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
        root.removeAllViews();
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        TextView bar = body("Opening " + relayHost + "… If your link’s service asks you to sign in, do it here; the app carries on by itself.");
        relayBar = bar;
        final String watching = relayHost;
        ui.postDelayed(() -> { if (watching.equals(relayHost) && relayBar != null && !relayError) relayStatus("Still waiting (" + (web != null && web.getUrl() != null ? Uri.parse(web.getUrl()).getHost() : "nothing loaded") + ", " + (web != null ? web.getProgress() : 0) + "%): " + watching + " isn’t letting this phone in. Page: " + relayPageInfo + ". Steps: " + String.join(" → ", relayLog) + ". Tap “Sign in to UGREEN first” and sign in with your UGREEN account."); }, 20000);
        bar.setTextSize(13); bar.setPadding(dp(16), dp(10), dp(16), dp(10));
        col.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        col.addView(web, new LinearLayout.LayoutParams(-1, 0, 1f));
        final String portal = ugreenPortal(relayHost);
        if (portal != null) {
            Button ug = button("Sign in to UGREEN first", true);
            ug.setOnClickListener(v -> openPortal(portal));
            LinearLayout.LayoutParams ulp = new LinearLayout.LayoutParams(-1, dp(48)); ulp.setMargins(dp(16), dp(6), dp(16), 0);
            col.addView(ug, ulp);
            // A UGREEN link that shows nothing usually means "sign in to UGREEN first": go there by itself after a few seconds.
            ui.postDelayed(() -> {
                if (!watching.equals(relayHost) || web == null) return;
                String cur = web.getUrl();
                if (cur == null || "about:blank".equals(cur) || relayPageInfo.contains("| 0 scripts")) openPortal(portal);
            }, 7000);
        }
        if (portal != null) watchPortal(watching, Net.hostOf(portal));
        pollRelay(watching);
        Button cancel = button("Cancel", false);
        cancel.setOnClickListener(v -> { relayHost = null; relayDone = null; web.loadUrl("about:blank"); desktopMode(false); if (cfg.paired()) offlineScreen("Sign-in was cancelled."); else manualScreen(null); });
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(-1, dp(48)); clp.setMargins(dp(16), dp(6), dp(16), dp(10));
        col.addView(cancel, clp);
        root.addView(col, new FrameLayout.LayoutParams(-1, -1));
        web.setBackgroundColor(Color.WHITE);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        relayError = false;
        relayLog.clear();
        relayEvent("open " + brief(Uri.parse(firstPage)));
        web.loadUrl(firstPage);
    }

    private void openPortal(String portal) {
        relayError = true;   // no "still waiting" warning while you type your UGREEN sign-in
        relayEvent("UGREEN sign-in " + Uri.parse(portal).getHost());
        desktopMode(true);
        relayInfo("Sign in with your UGREEN account (the one you use in the UGREEN app), and tick “Stay signed in”. Lumenflix then opens by itself and asks for your Lumenflix password.");
        web.loadUrl(portal);
        watchPortal(relayHost, Net.hostOf(portal));
    }

    /**
     * While UGREEN's own page is showing: as soon as you're signed in (its desktop shows and there's no password box),
     * go back to your Lumenflix link. UGREEN then lets the app through, and you never stay on UGREEN's desktop.
     * UGREEN's page changes without reloading after you sign in, so this looks every 1.5 seconds rather than waiting for a page load.
     */
    private void watchPortal(final String relay, final String portalHost) {
        final int[] signedInSeen = {0};
        final int gen = ++portalWatch;
        ui.postDelayed(new Runnable() {
            @Override public void run() {
                if (gen != portalWatch || relayHost == null || !relayHost.equals(relay) || web == null) return;
                String cur = web.getUrl();
                if (cur == null || !portalHost.equalsIgnoreCase(Net.hostOf(cur))) { ui.postDelayed(this, 1500); return; }
                final Runnable self = this;
                web.evaluateJavascript("(function(){try{var vis=function(e){var r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden';};"
                    + "var pw=[].slice.call(document.querySelectorAll('input[type=password]')).some(vis);"
                    + "var n=document.querySelectorAll('body *').length;var t=(document.body?document.body.innerText:'').trim().length;"
                    + "return (!pw&&document.readyState==='complete'&&n>60&&t>20)?'in':'out';}catch(e){return 'out';}})()", r -> {
                    if (gen != portalWatch || relayHost == null || !relayHost.equals(relay)) return;
                    signedInSeen[0] = r != null && r.contains("in") ? signedInSeen[0] + 1 : 0;
                    if (signedInSeen[0] >= 2) backToLumenflix(relay); else ui.postDelayed(self, 1500);
                });
            }
        }, 1500);
    }

    private void backToLumenflix(String relay) {
        if (relayHost == null || !relayHost.equals(relay) || web == null) return;
        if (++portalReturns > 3) {
            relayStatus("You’re signed in to UGREEN, but " + relay + " still sends the app back to UGREEN’s page. Open UGREEN’s Docker app and check that the Lumenflix container’s remote link is switched on.");
            return;
        }
        relayError = false;
        relayEvent("signed in to UGREEN, back to " + brief(Uri.parse(relayFirst)));
        relayInfo("Signed in to UGREEN. Opening Lumenflix…");
        web.loadUrl(relayFirst);   // still as a PC, in case UGREEN wants one more look; normal again once Lumenflix answers
        // If UGREEN asks again (for example a second step), keep watching and come back once more.
        String portal = ugreenPortal(relay);
        if (portal != null) watchPortal(relay, Net.hostOf(portal));
    }

    /** Every few seconds, quietly check whether your UGREEN link now lets the app through to Lumenflix. */
    private void pollRelay(final String host) {
        ui.postDelayed(new Runnable() {
            @Override public void run() {
                if (relayHost == null || !relayHost.equals(host)) return;
                bg.execute(() -> {
                    boolean ok = false;
                    try { Net.Resp r = call("GET", "https://" + host + "/api/hello", null, null, null, 8000); ok = r.code == 200 && "lumenflix".equals(r.json().optString("app")); } catch (Exception ignored) {}
                    final boolean fok = ok;
                    ui.post(() -> {
                        if (relayHost == null || !relayHost.equals(host)) return;
                        if (fok) relayPassed(); else ui.postDelayed(this, 4000);
                    });
                });
            }
        }, 4000);
    }

    private void relayPassed() {
        if (relayHost == null) return;
        boolean ugreen = isUgreenLink(Uri.parse("https://" + relayHost + "/"));
        Runnable d = relayDone; relayHost = null; relayDone = null; relayBar = null;
        if (web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
        web.loadUrl("about:blank");
        desktopMode(false);
        if (ugreen) webCall.setUserAgent(pcUA());   // the checks that follow must look like the browser that signed in
        if (d != null) d.run();
    }

    private void relayInfo(String msg) {
        if (relayBar == null) return;
        relayBar.setText(msg);
        relayBar.setTextColor(MUTED);
    }

    private void relayStatus(String msg) {
        if (relayBar == null) return;
        relayError = true;
        relayBar.setText(msg + (relayLog.isEmpty() ? "" : "\nSteps: " + String.join(" → ", relayLog)));
        relayBar.setTextColor(Color.parseColor("#FF8A80"));
    }

    private void relayPageLoaded(String pageUrl) {
        if (relayHost == null || !relayHost.equalsIgnoreCase(Net.hostOf(pageUrl))) return;
        final String host = relayHost;
        bg.execute(() -> {
            boolean ok = false;
            try { Net.Resp r = call("GET", "https://" + host + "/api/hello", null, null, null, 8000); ok = r.code == 200 && "lumenflix".equals(r.json().optString("app")); } catch (Exception ignored) {}
            if (ok) { ui.post(this::relayPassed); return; }
            // The app's own request has no UGREEN sign-in. The page has it, so ask from inside the page as well.
            ui.post(() -> askPage(host, 0));
        });
    }

    private void askPage(final String host, final int tries) {
        if (relayHost == null || !relayHost.equals(host) || web == null) return;
        String cur = web.getUrl();
        if (cur == null || !host.equalsIgnoreCase(Net.hostOf(cur))) return;
        web.evaluateJavascript("(function(){try{var x=new XMLHttpRequest();x.open('GET','/api/hello',false);x.send();"
            + "if(x.status!==200)return 'no';var j=JSON.parse(x.responseText);return j&&j.app==='lumenflix'?'yes':'no';}catch(e){return 'no';}})()", r -> {
            if (relayHost == null || !relayHost.equals(host)) return;
            if (r != null && r.contains("yes")) { relayEvent("Lumenflix answered inside the page"); relayPassed(); }
            else if (tries < 4) ui.postDelayed(() -> askPage(host, tries + 1), 2000);
        });
    }

    // ---------------------------------------------------------------- the Lumenflix window
    private void openWeb(String url, String path) {
        boolean secure = url.startsWith("https://");
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setCookie(url, "lf_dev=" + cfg.token() + "; Path=/; Max-Age=315360000; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : ""));
        cm.flush();
        if (web == null) web = makeWebView();
        desktopMode(false);
        if (isUgreenLink(Uri.parse(url))) { web.getSettings().setUserAgentString(pcUA()); webCall.setUserAgent(pcUA()); }   // UGREEN lets through the same browser that signed in
        web.setBackgroundColor(BG);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        base = url;
        if (web.getParent() != null && web.getParent() != root) ((ViewGroup) web.getParent()).removeView(web);
        if (web.getParent() == null) { root.removeAllViews(); root.addView(web, new FrameLayout.LayoutParams(-1, -1)); }
        web.loadUrl(url + (path != null && path.startsWith("/") ? path : "/"));
    }

    private WebView makeWebView() {
        WebView w = new WebView(this);
        w.setBackgroundColor(BG);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setGeolocationEnabled(false);
        // Photos zoom inside Lumenflix's own viewer (pinch, double-tap); Android's page zoom would fight it.
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setSafeBrowsingEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " LumenCastSettings LumenflixApp/" + BuildConfig.VERSION_NAME);
        appUA = s.getUserAgentString();
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, false);
        // After the app is updated, drop saved page files so the newest Lumenflix screens (like photo zoom) load.
        android.content.SharedPreferences sp = getSharedPreferences("lumenflix_app", MODE_PRIVATE);
        if (sp.getInt("pagesFor", 0) != BuildConfig.VERSION_CODE) { w.clearCache(true); sp.edit().putInt("pagesFor", BuildConfig.VERSION_CODE).apply(); }

        w.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if ("lumenflix".equals(u.getScheme())) { confirmLink(u); return true; }
                if (relayHost != null) { boolean block = !"https".equals(u.getScheme()); relayEvent((req.isRedirect() ? "redirect " : "go ") + brief(u) + (block ? " (blocked: not https)" : "")); return block; }   // relay sign-in pages: secure pages only
                if (sameServer(u)) {
                    if ("/app/cast-settings".equals(u.getPath())) {
                        if (req.isForMainFrame() && req.hasGesture()) openCastSettings(MainActivity.this);
                        return true;
                    }
                    if ("/app/signout".equals(u.getPath())) { signOut(); return true; }
                    if ("/app/update".equals(u.getPath())) { updater.check(true); return true; }
                    if ("/app/social".equals(u.getPath())) {
                        String t = u.getQueryParameter("u");
                        if (t != null && t.startsWith("https://") && t.length() < 400) { Intent i = new Intent(MainActivity.this, SocialActivity.class); i.putExtra(SocialActivity.X_URL, t); startActivity(i); }
                        return true;
                    }
                    if (u.getPath() != null && u.getPath().startsWith("/app/play/")) { playNative(u); return true; }
                    return false;
                }
                // Never hand player redirects or media links to external applications.
                if (req.isRedirect() || !req.hasGesture() || (u.getPath() != null &&
                        u.getPath().matches("(?i)(/(stream|watch|app/play|hls)/.*|.*[.](mp4|mkv|mov|m4v|webm|avi|m3u8|ts))"))) return true;
                // A model's pages (Instagram, X, OnlyFans...) always open in the built-in profile viewer, however the page asked for them.
                if ("https".equals(u.getScheme()) && SocialActivity.isSocial(u)) {
                    Intent i = new Intent(MainActivity.this, SocialActivity.class); i.putExtra(SocialActivity.X_URL, u.toString()); startActivity(i);
                    return true;
                }
                if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                }
                return true;   // never load other websites inside the app
            }

            @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError err) {
                // Only your NAS's own certificate, on a home address, and only the exact one we paired with.
                String fp = certFingerprint(err.getCertificate());
                if (relayHost != null && !Net.isHomeUrl(err.getUrl())) { relayEvent("certificate error " + err.getPrimaryError()); h.cancel(); relayStatus("The link’s security certificate wasn’t accepted (error " + err.getPrimaryError() + "). For your safety the app won’t continue."); return; }
                if (Net.isHomeUrl(err.getUrl()) && !cfg.certFp.isEmpty() && cfg.certFp.equals(fp)) h.proceed();
                else { h.cancel(); if (Net.isHomeUrl(err.getUrl())) ui.post(() -> offlineScreen("Your NAS’s security certificate changed, so the app stopped for your safety. Connect once from outside your home (or sign out and in again) to accept the new one.")); }
            }

            @Override public void onReceivedHttpAuthRequest(WebView v, HttpAuthHandler h, String host, String realm) {
                if (relayHost != null) { h.cancel(); relayStatus(host + " asked for a username and password the app can’t show. Open the link once in Chrome on this phone."); return; }
                // The server asks for the house password only when this phone's sign-in is no longer valid.
                h.cancel();
                ui.post(() -> connect(null));
            }

            @Override public void onReceivedError(WebView v, WebResourceRequest req, android.webkit.WebResourceError err) {
                if (relayHost != null) relayEvent("error " + err.getErrorCode() + " " + err.getDescription() + " @" + brief(req.getUrl()));
                if (relayHost != null && req.isForMainFrame()) { relayStatus("Couldn’t open " + req.getUrl().getHost() + ": " + err.getDescription() + " (" + err.getErrorCode() + ")"); return; }
                // The page couldn't load at all (you left home, the link dropped...): try the other way in.
                if (relayHost == null && req.isForMainFrame() && sameServer(req.getUrl())) {
                    final String path = req.getUrl().getEncodedPath();
                    long now = System.currentTimeMillis();
                    if (now - lastFailover < 10000) return;   // don't bounce back and forth
                    lastFailover = now;
                    ui.postDelayed(() -> { if (!connecting) connect(path); }, 800);
                }
            }

            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) {
                if (relayHost != null) { relayEvent("load " + brief(Uri.parse(url))); relayInfo("Loading " + Uri.parse(url).getHost() + "…"); }
            }

            @Override public void onPageFinished(WebView v, String url) {
                if (relayHost == null) return;
                String t = v.getTitle();
                relayInfo("Showing " + Uri.parse(url).getHost() + (t != null && !t.isEmpty() && !url.contains(t) ? " (“" + t + "”)" : "") + ". Sign in there if it asks; the app carries on by itself.");
                // Note what the page actually contains, so a blank page can be explained.
                v.evaluateJavascript("(function(){var h=document.documentElement?document.documentElement.outerHTML:'';return [document.title,(document.body?document.body.innerText:'').trim().slice(0,120),h.length+' chars',(h.match(/<script/g)||[]).length+' scripts',location.pathname].join(' | ');})()",
                    r -> relayPageInfo = r == null ? "" : r);
                relayPageLoaded(url);
            }

            @Override public void onReceivedHttpError(WebView v, WebResourceRequest req, android.webkit.WebResourceResponse resp) {
                if (relayHost != null && req.isForMainFrame()) relayEvent("HTTP " + resp.getStatusCode());
                if (relayHost != null && req.isForMainFrame() && resp.getStatusCode() >= 400 && resp.getStatusCode() != 401) relayStatus(req.getUrl().getHost() + " answered with error " + resp.getStatusCode() + " " + resp.getReasonPhrase());
                if (relayHost == null && req.isForMainFrame() && resp.getStatusCode() == 401) ui.post(() -> connect(null));
            }

            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                relayEvent("page crashed");
                root.removeView(v); v.destroy(); web = null;
                ui.post(() -> connect(null));
                return true;
            }
        });

        w.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback cb) {
                if (fullscreenView != null) { cb.onCustomViewHidden(); return; }
                fullscreenView = view; fullscreenDone = cb;
                root.addView(view, new FrameLayout.LayoutParams(-1, -1));
                root.setPadding(0, 0, 0, 0);
                setBarsHidden(true);
            }
            @Override public void onHideCustomView() { exitFullscreen(); }
            @Override public void onPermissionRequest(PermissionRequest r) { r.deny(); }   // no camera, microphone, etc.
        });

        w.setDownloadListener((url, ua, disposition, mime, length) -> {
            Uri u = Uri.parse(url);
            if (relayHost != null) { relayEvent("got a file instead of a page (" + mime + ", " + length + " bytes) @" + brief(u)); return; }
            if (!sameServer(u)) return;
            if (u.getPath() != null && u.getPath().matches("/stream/[A-Za-z0-9_-]+") && !"1".equals(u.getQueryParameter("dl"))) {
                playNative(u);
                return;
            }
            download(url, URLUtil.guessFileName(url, disposition, mime), mime);
        });
        return w;
    }

    private static int effectivePort(Uri uri) {
        return uri.getPort() >= 0 ? uri.getPort() : ("https".equals(uri.getScheme()) ? 443 : 80);
    }

    private boolean sameServer(Uri u) {
        if (base.isEmpty()) return false;
        Uri b = Uri.parse(base);
        return b.getScheme().equals(u.getScheme()) && b.getHost() != null && b.getHost().equalsIgnoreCase(u.getHost()) && effectivePort(b) == effectivePort(u);
    }

    static void openCastSettings(Activity activity) {
        try {
            activity.startActivity(new Intent(android.provider.Settings.ACTION_CAST_SETTINGS));
        } catch (android.content.ActivityNotFoundException | SecurityException e) {
            android.widget.Toast.makeText(activity, "Use Cast or Smart View in Quick Settings",
                    android.widget.Toast.LENGTH_LONG).show();
        }
    }

    /** Lumenflix asked for the built-in player (the browser engine can't play this file). */
    private void playNative(Uri u) {
        String id = u.getLastPathSegment();
        if (id == null || !id.matches("[A-Za-z0-9_-]{1,64}")) return;
        Intent i = new Intent(this, PlayerActivity.class);
        i.putExtra(PlayerActivity.X_BASE, base);
        i.putExtra(PlayerActivity.X_UA, web.getSettings().getUserAgentString());
        i.putExtra(PlayerActivity.X_REMUX, !"0".equals(u.getQueryParameter("remux")));
        i.putExtra(PlayerActivity.X_ID, id);
        i.putExtra(PlayerActivity.X_TOKEN, cfg.token());
        i.putExtra(PlayerActivity.X_PIN, cfg.certFp);
        try { i.putExtra(PlayerActivity.X_START, Double.parseDouble(u.getQueryParameter("t"))); } catch (Exception ignored) {}
        try { i.putExtra(PlayerActivity.X_DUR, Double.parseDouble(u.getQueryParameter("dur"))); } catch (Exception ignored) {}
        try { i.putExtra("fileSize", Long.parseLong(u.getQueryParameter("size"))); } catch (NumberFormatException ignored) {}
        try { i.putExtra("sourceWidth", Integer.parseInt(u.getQueryParameter("width"))); } catch (NumberFormatException ignored) {}
        i.putExtra(PlayerActivity.X_TITLE, u.getQueryParameter("title"));
        i.putExtra(PlayerActivity.X_CONVERT, "1".equals(u.getQueryParameter("conv")));
        i.putExtra(PlayerActivity.X_READY, "1".equals(u.getQueryParameter("ready")));
        String sub = u.getQueryParameter("sub");
        if (sub != null && sub.matches("[a-z][0-9]{1,3}")) i.putExtra(PlayerActivity.X_SUB, sub);
        CookieManager.getInstance().flush();
        startActivity(i);
    }

    @Override protected void onRestart() {
        super.onRestart();
        // Back from the built-in player: refresh the page so Continue watching shows where you stopped.
        if (web != null && web.getParent() != null && !base.isEmpty()) web.reload();
    }

    private void exitFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView);
        fullscreenView = null;
        if (fullscreenDone != null) fullscreenDone.onCustomViewHidden();
        fullscreenDone = null;
        setBarsHidden(false);
        root.requestApplyInsets();
    }

    private void setBarsHidden(boolean hide) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            if (hide) { c.hide(WindowInsets.Type.systemBars()); c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); }
            else c.show(WindowInsets.Type.systemBars());
        } else {
            getWindow().getDecorView().setSystemUiVisibility(hide
                ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                : View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    private void signOut() {
        new AlertDialog.Builder(this).setMessage("Sign this phone out of Lumenflix? You’ll need your password to sign in again.")
            .setPositiveButton("Sign out", (d, w) -> {
                String b = base, t = cfg.token(), pin = cfg.certFp;
                bg.execute(() -> { try { call("POST", b + "/api/app/signout", new JSONObject(), t, pin, 6000); } catch (Exception ignored) {} });
                forget();
                findServer();
            }).setNegativeButton("Cancel", null).show();
    }

    // ---------------------------------------------------------------- switch between home and remote address when the network changes
    private void watchNetwork() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        netCb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { ui.removeCallbacks(recheck); ui.postDelayed(recheck, 2000); }
            @Override public void onLost(Network n) { ui.removeCallbacks(recheck); ui.postDelayed(recheck, 2000); }
        };
        try { cm.registerDefaultNetworkCallback(netCb); } catch (Exception ignored) {}
    }

    /**
     * After any network change: if we're on the home address and the NAS no longer answers there, switch to your
     * remote link; if we're on the remote link and the NAS answers at home (you just got home), switch back.
     * Only "your NAS answering with its own id" counts as home, not just "being on some Wi-Fi".
     */
    private final Runnable recheck = () -> {
        if (base.isEmpty() || web == null || web.getParent() == null || fullscreenView != null || connecting) return;
        final String current = base;
        final boolean onHome = Net.isHomeUrl(current);
        bg.execute(() -> {
            boolean homeReachable = false;
            for (String ip : cfg.local) if (Discovery.hello(ip, cfg.httpPort, cfg.serverId) != null) { homeReachable = true; break; }
            final boolean switchNow = onHome ? !homeReachable : homeReachable;
            if (switchNow) ui.post(() -> { if (current.equals(base)) connect(currentPath()); });
        });
    };

    private String currentPath() {
        try { Uri u = Uri.parse(web.getUrl()); if (!sameServer(u)) return null; return u.getEncodedPath() + (u.getEncodedQuery() != null ? "?" + u.getEncodedQuery() : ""); } catch (Exception e) { return null; }
    }

    // ---------------------------------------------------------------- downloads (saved to your phone's Downloads folder)
    private void download(String url, String fileName, String mime) {
        Toast.makeText(this, "Downloading " + fileName + "…", Toast.LENGTH_SHORT).show();
        final Context app = getApplicationContext();
        final String token = cfg.token(), pin = cfg.certFp;
        bg.execute(() -> {
            String msg;
            try {
                HttpURLConnection c = Net.open(url, token, pin, 15000, new String[1]);
                c.setReadTimeout(60000);
                c.setRequestProperty("Accept", "*/*");
                if (c.getResponseCode() != 200) throw new Exception("server said " + c.getResponseCode());
                try (InputStream in = c.getInputStream(); OutputStream out = openDownload(app, fileName, mime)) {
                    byte[] buf = new byte[256 * 1024]; int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                } finally { c.disconnect(); }
                msg = "Saved " + fileName + " to Downloads";
            } catch (Exception e) { msg = "Download failed: " + e.getMessage(); }
            final String m = msg;
            ui.post(() -> Toast.makeText(app, m, Toast.LENGTH_LONG).show());
        });
    }

    private static OutputStream openDownload(Context c, String name, String mime) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            if (mime != null && !mime.isEmpty()) v.put(MediaStore.Downloads.MIME_TYPE, mime);
            Uri u = c.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) throw new Exception("couldn’t create the file");
            return c.getContentResolver().openOutputStream(u);
        }
        File dir = c.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) throw new Exception("no storage");
        return new FileOutputStream(new File(dir, name.replaceAll("[/\\\\]", "_")));
    }

    // ---------------------------------------------------------------- helpers
    private static String certFingerprint(SslCertificate c) {
        if (c == null) return "";
        try {
            if (Build.VERSION.SDK_INT >= 29 && c.getX509Certificate() != null) return Net.fingerprint(c.getX509Certificate().getEncoded());
            byte[] der = SslCertificate.saveState(c).getByteArray("x509-certificate");
            return der == null ? "" : Net.fingerprint(der);
        } catch (Exception e) { return ""; }
    }

    private static String deviceName() {
        String m = Build.MODEL == null ? "Android phone" : Build.MODEL;
        return m.length() > 40 ? m.substring(0, 40) : m;
    }

    private static int parseInt(String s, int d) { try { return Integer.parseInt(s); } catch (Exception e) { return d; } }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void show(View content) {
        if (web != null && web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
        root.removeAllViews();
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.addView(content);
        root.addView(sv, new FrameLayout.LayoutParams(-1, -1));
    }

    private void showWait(String text) {
        LinearLayout box = panel();
        ProgressBar pb = new ProgressBar(this);
        pb.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        box.addView(pb);
        TextView t = body(text); t.setGravity(Gravity.CENTER);
        box.addView(t);
        show(box);
    }

    private LinearLayout panel() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setPadding(dp(28), dp(40), dp(28), dp(40));
        l.setLayoutParams(new ViewGroup.LayoutParams(-1, -1));
        TextView brand = new TextView(this);
        brand.setText("LUMENFLIX");
        brand.setTextColor(ACCENT);
        brand.setTextSize(15);
        brand.setLetterSpacing(0.25f);
        brand.setTypeface(Typeface.DEFAULT_BOLD);
        brand.setGravity(Gravity.CENTER);
        brand.setPadding(0, 0, 0, dp(28));
        l.addView(brand);
        return l;
    }

    private TextView title(String s) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextColor(TEXT); t.setTextSize(24); t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER); t.setPadding(0, 0, 0, dp(12));
        return t;
    }

    private TextView body(String s) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextColor(MUTED); t.setTextSize(15); t.setLineSpacing(0, 1.25f);
        t.setGravity(Gravity.CENTER); t.setPadding(0, dp(6), 0, dp(10));
        t.setMaxWidth(dp(420));
        return t;
    }

    private TextView errorText(String s) {
        TextView t = body(s); t.setTextColor(Color.parseColor("#FF8A80"));
        return t;
    }

    private EditText field(String hint, boolean password) {
        EditText e = new EditText(this);
        e.setHint(hint); e.setHintTextColor(MUTED); e.setTextColor(TEXT); e.setTextSize(17);
        e.setSingleLine(true);
        e.setInputType(password ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_CLASS_TEXT);
        e.setImeOptions(password ? EditorInfo.IME_ACTION_GO : EditorInfo.IME_ACTION_NEXT);
        if (password) { e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_YES); e.setTypeface(Typeface.DEFAULT); }
        GradientDrawable g = new GradientDrawable(); g.setColor(FIELD); g.setCornerRadius(dp(10));
        e.setBackground(g);
        e.setPadding(dp(16), dp(14), dp(16), dp(14));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.topMargin = dp(10);
        e.setLayoutParams(lp);
        return e;
    }

    /** A password box with an eye button that shows or hides what you typed. */
    private View withEye(EditText e) {
        FrameLayout f = new FrameLayout(this);
        LinearLayout.LayoutParams flp = new LinearLayout.LayoutParams(-1, -2);
        flp.topMargin = dp(10);
        f.setLayoutParams(flp);
        e.setLayoutParams(new FrameLayout.LayoutParams(-1, -2));
        e.setPadding(dp(16), dp(14), dp(56), dp(14));
        f.addView(e);
        android.widget.ImageButton eye = new android.widget.ImageButton(this);
        eye.setImageResource(R.drawable.ic_eye);
        eye.setBackground(null);
        eye.setContentDescription("Show password");
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.END | Gravity.CENTER_VERTICAL);
        lp.rightMargin = dp(4);
        f.addView(eye, lp);
        eye.setOnClickListener(v -> {
            boolean show = (e.getInputType() & InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD) != InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD;
            int sel = e.getSelectionEnd();
            e.setInputType(InputType.TYPE_CLASS_TEXT | (show ? InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD : InputType.TYPE_TEXT_VARIATION_PASSWORD));
            e.setTypeface(Typeface.DEFAULT);
            e.setSelection(Math.max(0, Math.min(sel, e.length())));
            eye.setImageResource(show ? R.drawable.ic_eye_off : R.drawable.ic_eye);
            eye.setContentDescription(show ? "Hide password" : "Show password");
        });
        return f;
    }

    private Button button(String text, boolean primary) {
        Button b = new Button(this);
        b.setText(text); b.setAllCaps(false); b.setTextSize(16);
        b.setTextColor(primary ? Color.BLACK : TEXT);
        GradientDrawable g = new GradientDrawable(); g.setCornerRadius(dp(10));
        g.setColor(primary ? ACCENT : Color.TRANSPARENT);
        if (!primary) g.setStroke(dp(1), Color.parseColor("#3A3A42"));
        b.setBackground(g);
        b.setStateListAnimator(null);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, dp(52));
        lp.topMargin = dp(14);
        b.setLayoutParams(lp);
        return b;
    }
}
