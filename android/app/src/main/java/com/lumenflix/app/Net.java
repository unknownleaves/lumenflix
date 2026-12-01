package com.lumenflix.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Locale;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Small HTTP helper. Rules:
 *  - Public addresses (your UGREEN link) use Android's normal certificate checks, nothing special.
 *  - Home addresses (192.168.x.x etc.) use the NAS's own self-signed certificate. Before pairing the app
 *    remembers its fingerprint; after pairing it only talks to a server showing exactly that certificate.
 */
final class Net {
    static final int MAX_BODY = 256 * 1024;

    static final class Resp {
        int code; String body = ""; String certFp = ""; boolean askedPassword; String location = "", type = ""; boolean relay;
        /** The link's own service (not Lumenflix) answered: it wants a browser sign-in first. */
        boolean needsBrowser() { return relay; }
        /** True when this looks like a Lumenflix reply (JSON), not a relay's own page or redirect. */
        boolean isJson() { return type.contains("json"); }
        String describe() { return code >= 300 && code < 400 ? "was sent to " + hostOf(location) : code == 200 ? "got a web page instead" : "answered " + code; }
        JSONObject json() { try { return new JSONObject(body); } catch (Exception e) { return new JSONObject(); } }
    }

    static volatile String userAgent = "LumenflixApp/" + BuildConfig.VERSION_NAME;

    static String hostOf(String url) { try { return new URL(url).getHost(); } catch (Exception e) { return "another page"; } }

    static Resp get(String url, String token, String pin, int timeoutMs) throws IOException { return send("GET", url, null, token, pin, timeoutMs); }
    static Resp post(String url, JSONObject body, String token, String pin, int timeoutMs) throws IOException { return send("POST", url, body, token, pin, timeoutMs); }

    static HttpURLConnection open(String url, String token, String pin, int timeoutMs, String[] fpOut) throws IOException {
        URL u = new URL(url);
        String proto = u.getProtocol();
        if (!proto.equals("https") && !(proto.equals("http") && isPrivateIp(u.getHost())))
            throw new IOException("Refusing an unsafe address");
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(timeoutMs < 1000 ? 1500 : Math.max(timeoutMs, 8000));
        c.setUseCaches(false);
        c.setRequestProperty("X-Lumenflix", "1");
        c.setRequestProperty("Accept", "application/json");
        c.setRequestProperty("User-Agent", userAgent);
        if (!isPrivateIp(u.getHost())) {
            // Share the in-app browser's cookies with your remote link, so a relay sign-in (e.g. UGREEN's) counts for the app too.
            try { String ck = android.webkit.CookieManager.getInstance().getCookie(url); if (ck != null && !ck.isEmpty()) c.setRequestProperty("Cookie", ck); } catch (Exception ignored) {}
        }
        if (token != null && !token.isEmpty()) c.setRequestProperty("X-Lumenflix-Device", token);
        if (c instanceof HttpsURLConnection && isPrivateIp(u.getHost())) pinned((HttpsURLConnection) c, pin, fpOut);
        return c;
    }

    private static Resp send(String method, String url, JSONObject body, String token, String pin, int timeoutMs) throws IOException {
        // Follow a few redirects, but only within the same address (a relay setting a cookie, for example).
        Resp r = null;
        for (int hop = 0; hop < 4; hop++) {
            r = send1(method, url, body, token, pin, timeoutMs);
            if (r.code < 300 || r.code >= 400 || r.location.isEmpty()) return r;
            String next;
            try { next = new URL(new URL(url), r.location).toString(); } catch (Exception e) { return r; }
            r.location = next;
            if (!hostOf(next).equalsIgnoreCase(hostOf(url)) || !next.startsWith(url.substring(0, url.indexOf(':')))) return r;
            if (!"GET".equals(method)) return r;
            url = next;
        }
        return r;
    }

    private static Resp send1(String method, String url, JSONObject body, String token, String pin, int timeoutMs) throws IOException {
        String[] fp = { "" };
        HttpURLConnection c = open(url, token, pin, timeoutMs, fp);
        try {
            c.setRequestMethod(method);
            if (body != null) {
                byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setFixedLengthStreamingMode(b.length);
                try (OutputStream o = c.getOutputStream()) { o.write(b); }
            }
            Resp r = new Resp();
            r.code = c.getResponseCode();
            r.askedPassword = c.getHeaderField("WWW-Authenticate") != null;
            r.location = c.getHeaderField("Location") == null ? "" : c.getHeaderField("Location");
            r.type = c.getContentType() == null ? "" : c.getContentType().toLowerCase(Locale.US);
            r.relay = !isPrivateIp(c.getURL().getHost()) && ((r.code >= 300 && r.code < 400) || (r.code == 200 && !r.isJson()));
            if (!isPrivateIp(c.getURL().getHost())) {
                java.util.List<String> sc = c.getHeaderFields().get("Set-Cookie");
                if (sc != null) try { for (String v : sc) android.webkit.CookieManager.getInstance().setCookie(url, v); } catch (Exception ignored) {}
            }
            InputStream in = r.code >= 400 ? c.getErrorStream() : c.getInputStream();
            r.body = in == null ? "" : read(in);
            r.certFp = fp[0];
            return r;
        } finally { c.disconnect(); }
    }

    private static String read(InputStream in) throws IOException {
        try (InputStream i = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while ((n = i.read(buf)) > 0) { out.write(buf, 0, n); if (out.size() > MAX_BODY) throw new IOException("Reply too big"); }
            return out.toString("UTF-8");
        }
    }

    /** Trust exactly one self-signed certificate on a home address (or record it the first time). */
    private static void pinned(HttpsURLConnection c, final String pin, final String[] fpOut) throws IOException {
        try {
            TrustManager tm = new X509TrustManager() {
                public void checkClientTrusted(X509Certificate[] chain, String a) throws CertificateException { throw new CertificateException("no"); }
                public void checkServerTrusted(X509Certificate[] chain, String a) throws CertificateException {
                    if (chain == null || chain.length == 0) throw new CertificateException("No certificate");
                    String fp = fingerprint(chain[0].getEncoded());
                    if (pin != null && !pin.isEmpty() && !pin.equals(fp)) throw new CertificateException("Certificate changed");
                    fpOut[0] = fp;
                }
                public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            };
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(null, new TrustManager[]{ tm }, null);
            c.setSSLSocketFactory(ctx.getSocketFactory());
            // The certificate is checked by fingerprint above; the name check only needs to see a home address.
            c.setHostnameVerifier((host, session) -> isPrivateIp(host));
        } catch (Exception e) { throw new IOException(e); }
    }

    static String fingerprint(byte[] der) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(der);
            StringBuilder sb = new StringBuilder();
            for (byte b : h) sb.append(String.format(Locale.US, "%02x", b));
            return sb.toString();
        } catch (Exception e) { return ""; }
    }

    /** Literal private IPv4 addresses only (home networks and Tailscale; no names, so DNS can't be used to trick the app). */
    static boolean isPrivateIp(String host) {
        if (host == null || !host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false;
        try {
            InetAddress a = InetAddress.getByName(host);
            if (a.isSiteLocalAddress() && !a.isLoopbackAddress()) return true;
            byte[] b = a.getAddress();
            return (b[0] & 255) == 100 && (b[1] & 255) >= 64 && (b[1] & 255) <= 127;   // Tailscale / private VPN addresses (100.64.0.0/10)
        } catch (Exception e) { return false; }
    }

    static boolean isHomeUrl(String url) {
        try { return isPrivateIp(new URL(url).getHost()); } catch (Exception e) { return false; }
    }
}
