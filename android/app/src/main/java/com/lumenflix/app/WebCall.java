package com.lumenflix.app;

import android.app.Activity;
import android.net.Uri;
import android.os.Handler;
import android.view.ViewGroup;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.net.http.SslError;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Talks to your remote link (for example UGREEN's ugdocker.link) from inside an invisible in-app browser.
 * Some relay services only let real browsers through; this way the app's requests look exactly like the
 * Lumenflix page itself asking. Nothing is exposed to web pages: the app only reads back a result.
 */
final class WebCall {
    private final Activity act;
    private final Handler ui;
    private WebView wv;
    private String loadedOrigin = "";
    private String ua, defaultUA;
    /** Look exactly like the visible window (UGREEN's link only lets through the browser you signed in with). null = the app's usual one. */
    void setUserAgent(String newUA) {
        if (newUA != null && newUA.equals(ua) || newUA == null && ua == null) return;
        ua = newUA; loadedOrigin = "";
        if (wv != null) wv.getSettings().setUserAgentString(ua != null ? ua : defaultUA);
    }
    private boolean loading;
    private int seq;
    private final List<Runnable> waiting = new ArrayList<>();
    private final Runnable settled = this::runWaiting;

    WebCall(Activity act, Handler ui) { this.act = act; this.ui = ui; }

    static String originOf(String url) {
        try { Uri u = Uri.parse(url); return u.getScheme() + "://" + u.getEncodedAuthority(); } catch (Exception e) { return ""; }
    }

    private void ensure() {
        if (wv != null) return;
        wv = new WebView(act);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setSafeBrowsingEnabled(true);
        if (defaultUA == null) defaultUA = s.getUserAgentString() + " LumenflixApp/" + BuildConfig.VERSION_NAME;
        s.setUserAgentString(ua != null ? ua : defaultUA);
        wv.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !"https".equals(r.getUrl().getScheme()); }
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap f) { ui.removeCallbacks(settled); }
            @Override public void onPageFinished(WebView v, String url) { loadedOrigin = originOf(url); ui.removeCallbacks(settled); ui.postDelayed(settled, 300); }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) { loadedOrigin = ""; ui.removeCallbacks(settled); ui.postDelayed(settled, 100); }
            }
            @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) { h.cancel(); }   // remote links must have a valid certificate
        });
        wv.setAlpha(0f);
        act.addContentView(wv, new ViewGroup.LayoutParams(1, 1));
    }

    private void runWaiting() {
        loading = false;
        List<Runnable> w = new ArrayList<>(waiting); waiting.clear();
        for (Runnable r : w) r.run();
    }

    void destroy() { if (wv != null) { wv.destroy(); wv = null; } }

    /** Blocking. Call from a background thread only. */
    Net.Resp call(String method, String url, JSONObject body, String token, int timeoutMs) {
        final Net.Resp out = new Net.Resp();
        final CountDownLatch done = new CountDownLatch(1);
        final String origin = originOf(url);
        String p; try { Uri u = Uri.parse(url); p = u.getEncodedPath() + (u.getEncodedQuery() != null ? "?" + u.getEncodedQuery() : ""); } catch (Exception e) { p = "/"; }
        final String path = p;
        ui.post(() -> {
            ensure();
            Runnable go = () -> {
                if (!origin.equals(loadedOrigin)) { out.relay = true; done.countDown(); return; }   // ended up on the link service's own page
                final String key = "__lf" + (++seq);
                StringBuilder h = new StringBuilder("{'X-Lumenflix':'1','Accept':'application/json'");
                if (token != null && !token.isEmpty()) h.append(",'X-Lumenflix-Device':").append(JSONObject.quote(token));
                if (body != null) h.append(",'Content-Type':'application/json'");
                h.append("}");
                String js = "(function(){window." + key + "=null;fetch(" + JSONObject.quote(path) + ",{method:" + JSONObject.quote(method)
                    + ",headers:" + h + (body != null ? ",body:" + JSONObject.quote(body.toString()) : "") + ",credentials:'same-origin',cache:'no-store'})"
                    + ".then(function(r){return r.text().then(function(t){window." + key + "=JSON.stringify({c:r.status,t:t.slice(0,262144),ct:r.headers.get('content-type')||'',w:!!r.headers.get('www-authenticate'),rd:r.redirected});});})"
                    + ".catch(function(e){window." + key + "=JSON.stringify({c:-1,t:String(e)});});})();";
                wv.evaluateJavascript(js, null);
                final long until = System.currentTimeMillis() + timeoutMs;
                Runnable poll = new Runnable() {
                    @Override public void run() {
                        if (wv == null) { done.countDown(); return; }
                        wv.evaluateJavascript("window." + key + "||null", v -> {
                            try {
                                Object val = v == null ? null : new JSONTokener(v).nextValue();
                                if (val instanceof String) {
                                    JSONObject o = new JSONObject((String) val);
                                    out.code = o.optInt("c", -1);
                                    out.body = o.optString("t", "");
                                    out.type = o.optString("ct", "").toLowerCase(java.util.Locale.US);
                                    out.askedPassword = o.optBoolean("w");
                                    // a failed request (blocked or bounced elsewhere) or a page that isn't Lumenflix's: the link service wants a browser sign-in
                                    out.relay = out.code <= 0 || (out.code < 400 && !out.isJson());
                                    if (out.relay) loadedOrigin = "";   // load the page again next time
                                    wv.evaluateJavascript("delete window." + key, null);
                                    done.countDown();
                                    return;
                                }
                            } catch (Exception ignored) {}
                            if (System.currentTimeMillis() > until) { done.countDown(); return; }
                            ui.postDelayed(this, 200);
                        });
                    }
                };
                ui.postDelayed(poll, 150);
            };
            if (origin.equals(loadedOrigin) && !loading) { go.run(); return; }
            waiting.add(go);
            if (!loading) { loading = true; wv.loadUrl(origin + "/api/hello"); }
        });
        try { done.await(timeoutMs + 20000L, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}
        return out;
    }
}
