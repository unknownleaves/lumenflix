package com.lumenflix.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * A model's own page (Instagram, X, OnlyFans...) shown inside Lumenflix, like an embedded profile.
 * It's a plain browser window: secure pages only, no access to your files, camera or microphone, and nothing from
 * Lumenflix is shared with the page. You can sign in to your own Instagram or X here to see more; that sign-in stays
 * in this app until you sign the app out.
 */
public class SocialActivity extends Activity {
    static final String X_URL = "url";
    private static final String[] SITES = { "instagram.com", "x.com", "twitter.com", "onlyfans.com", "fansly.com", "manyvids.com", "tiktok.com",
        "threads.net", "bsky.app", "reddit.com", "linktr.ee", "snapchat.com", "facebook.com" };
    /** Pages that belong in the profile viewer rather than the phone's browser. */
    static boolean isSocial(Uri u) {
        String h = u.getHost(); if (h == null) return false;
        h = h.toLowerCase(java.util.Locale.US);
        for (String d : SITES) if (h.equals(d) || h.endsWith("." + d)) return true;
        return false;
    }
    private WebView web;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Uri start = Uri.parse(String.valueOf(getIntent().getStringExtra(X_URL)));
        if (!"https".equals(start.getScheme()) || start.getHost() == null) { finish(); return; }

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setBackgroundColor(Color.parseColor("#0B0A0F"));
        col.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) { android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime()); v.setPadding(i.left, i.top, i.right, i.bottom); }
            else v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int p = dp(8); bar.setPadding(p, p, p, p);
        Button close = smallButton("✕ Close");
        close.setContentDescription("Close and go back to Lumenflix");
        close.setOnClickListener(v -> finish());
        TextView title = new TextView(this);
        title.setTextColor(Color.parseColor("#F4EDE1")); title.setTextSize(15); title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setSingleLine(true); title.setPadding(dp(10), 0, dp(10), 0);
        title.setText(start.getHost().replaceFirst("^www\\.", ""));
        Button ext = smallButton("Open app ↗");
        ext.setContentDescription("Open this page in its own app or your browser");
        ext.setOnClickListener(v -> { try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(web.getUrl() != null ? web.getUrl() : start.toString()))); } catch (Exception ignored) {} });
        bar.addView(close, new LinearLayout.LayoutParams(-2, dp(44)));
        bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1f));
        bar.addView(ext, new LinearLayout.LayoutParams(-2, dp(44)));
        col.addView(bar, new LinearLayout.LayoutParams(-1, -2));

        ProgressBar progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        col.addView(progress, new LinearLayout.LayoutParams(-1, dp(3)));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setGeolocationEnabled(false);
        s.setSafeBrowsingEnabled(true);
        s.setSupportZoom(true); s.setBuiltInZoomControls(true); s.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);   // signing in to Instagram/X uses their own helper sites
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("https".equals(u.getScheme())) { title.setText(u.getHost() == null ? "" : u.getHost().replaceFirst("^www\\.", "")); return false; }
                return true;   // app links (instagram://, intent://), plain http and anything else are not opened from here
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int pct) { progress.setProgress(pct); progress.setVisibility(pct >= 100 ? android.view.View.INVISIBLE : android.view.View.VISIBLE); }
            @Override public void onPermissionRequest(PermissionRequest r) { r.deny(); }
        });
        web.setDownloadListener((url, ua, cd, mime, len) -> { });   // no downloads from these pages
        col.addView(web, new LinearLayout.LayoutParams(-1, 0, 1f));
        setContentView(col);
        web.loadUrl(start.toString());
    }

    private Button smallButton(String text) {
        Button b = new Button(this);
        b.setText(text); b.setAllCaps(false); b.setTextSize(14);
        b.setTextColor(Color.parseColor("#F5B544"));
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setPadding(dp(12), 0, dp(12), 0);
        return b;
    }
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed(); }
    @Override protected void onPause() { super.onPause(); if (web != null) web.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onDestroy() { if (web != null) { ((ViewGroup) web.getParent()).removeView(web); web.destroy(); } super.onDestroy(); }
}
