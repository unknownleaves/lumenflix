package com.lumenflix.app;

import android.net.Uri;
import android.webkit.CookieManager;

import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSpec;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;

/**
 * Feeds the video player from your Lumenflix server using the app's own connection rules:
 * the pinned certificate at home, normal https checks away, this phone's key, and your profile.
 */
@UnstableApi
final class NetDataSource extends BaseDataSource {
    private final String token, pin, agent;
    private RemoteVideo remote;
    private HttpURLConnection conn;
    private InputStream in;
    private Uri uri;
    private long left;
    private boolean opened;

    private final java.util.concurrent.atomic.AtomicLong received;
    NetDataSource(String token, String pin, String agent, java.util.concurrent.atomic.AtomicLong received) {
        super(true);
        this.received = received;
        this.token = token;
        this.pin = pin;
        this.agent = agent;
    }

    private HttpURLConnection connect() throws IOException {
        String url = uri.toString();
        HttpURLConnection c = Net.open(url, token, pin, 15000, new String[1]);
        c.setReadTimeout(30000);
        c.setRequestProperty("Accept", "*/*");
        if (agent != null) c.setRequestProperty("User-Agent", agent);
        String ck = CookieManager.getInstance().getCookie(url);
        if (ck != null && !ck.isEmpty()) c.setRequestProperty("Cookie", ck);
        return c;
    }

    @Override public long open(DataSpec spec) throws IOException {
        uri = spec.uri;
        transferInitializing(spec);
        String path = uri.getPath();
        if (path != null && path.matches("/stream/[^/]+(/ready)?") && !Net.isHomeUrl(uri.toString())) {
            remote = new RemoteVideo(this::connect);
            left = remote.open(spec.position, spec.length);
            opened = true;
            transferStarted(spec);
            return left;
        }
        if (spec.position > 0 && path != null && path.endsWith("/convert"))
            throw new IOException("Converted streams resume by time only");
        conn = connect();
        long pos = spec.position, len = spec.length;
        if (pos != 0 || len != C.LENGTH_UNSET) conn.setRequestProperty("Range", "bytes=" + pos + "-" + (len == C.LENGTH_UNSET ? "" : String.valueOf(pos + len - 1)));
        int code = conn.getResponseCode();
        RemoteVideo.check(conn);
        in = conn.getInputStream();
        long cl = conn.getContentLengthLong();
        if (code == 200 && pos > 0) {   // the server sent the whole file: skip to where we need to be
            long skip = pos;
            while (skip > 0) { long s = in.skip(skip); if (s <= 0) { if (in.read() < 0) throw new IOException("File ended early"); s = 1; } skip -= s; }
            if (cl >= 0) cl -= pos;
        }
        left = len != C.LENGTH_UNSET ? len : (cl >= 0 ? cl : C.LENGTH_UNSET);
        opened = true;
        transferStarted(spec);
        return left;
    }

    @Override public int read(byte[] buf, int off, int n) throws IOException {
        if (n == 0) return 0;
        if (left == 0) return C.RESULT_END_OF_INPUT;
        int want = left == C.LENGTH_UNSET ? n : (int) Math.min(n, left);
        int r = remote == null ? in.read(buf, off, want) : remote.read(buf, off, want);
        if (r < 0 && left > 0) throw new java.io.EOFException("Video interrupted");
        if (r < 0) return C.RESULT_END_OF_INPUT;
        if (left != C.LENGTH_UNSET) left -= r;
        received.addAndGet(r);
        bytesTransferred(r);
        return r;
    }

    @Override public Uri getUri() { return uri; }

    @Override public void close() {
        closeQuietly();
        if (opened) { opened = false; transferEnded(); }
    }

    private void closeQuietly() {
        if (remote != null) { remote.close(); remote = null; }
        try { if (in != null) in.close(); } catch (IOException ignored) {}
        if (conn != null) conn.disconnect();
        in = null; conn = null;
    }
}
