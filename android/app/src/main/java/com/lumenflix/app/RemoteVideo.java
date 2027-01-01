package com.lumenflix.app;

import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Short, seekable requests avoid long-response limits on remote relays. */
final class RemoteVideo implements AutoCloseable {
    interface Connection { HttpURLConnection open() throws IOException; }
    private static final Pattern RANGE = Pattern.compile("bytes (\\d+)-(\\d+)/(\\d+)", Pattern.CASE_INSENSITIVE);
    private static final long CHUNK = 4L * 1024 * 1024;
    private final Connection connection;
    private HttpURLConnection http;
    private InputStream stream;
    private boolean initial;
    private long position, end, partEnd, total = -1;

    RemoteVideo(Connection connection) { this.connection = connection; }

    long open(long start, long length) throws IOException {
        initial = true;
        total = -1;
        position = start;
        end = length < 0 ? Long.MAX_VALUE : Math.addExact(start, length);
        next();
        return end == Long.MAX_VALUE ? -1 : end - start;
    }

    static void check(HttpURLConnection c) throws IOException {
        int status = c.getResponseCode();
        String type = c.getContentType();
        if (status != 200 && status != 206) throw new IOException("Server responded " + status);
        if (type != null && (type.startsWith("text/html") || type.startsWith("application/json")))
            throw new IOException("Expected media. Check remote sign-in.");
    }

    private void next() throws IOException {
        close();
        http = connection.open();
        // A relay may buffer its whole response. Fetch header/seek data first,
        // then use larger reads for sustained playback.
        long limit = Math.min(end, position + (initial ? 512 * 1024 : CHUNK));
        initial = false;
        http.setRequestProperty("Range", "bytes=" + position + "-" + (limit - 1));
        http.setRequestProperty("Accept-Encoding", "identity");
        check(http);
        if (http.getResponseCode() == 206) {
            Matcher m = RANGE.matcher(String.valueOf(http.getHeaderField("Content-Range")));
            if (!m.matches()) throw new IOException("Missing byte range");
            try {
                long size = Long.parseLong(m.group(3));
                long last = Long.parseLong(m.group(2));
                if (Long.parseLong(m.group(1)) != position || last < position || last >= size ||
                        (total >= 0 && size != total)) throw new IOException("Inconsistent byte range");
                total = size;
                end = Math.min(end, total);
                partEnd = Math.min(end, last + 1);
            } catch (NumberFormatException e) { throw new IOException("Invalid byte range", e); }
        } else {
            // Don't silently download gigabytes to discard them on a seek.
            if (position != 0) throw new IOException("Relay ignored byte range");
            long size = http.getContentLengthLong();
            if (size >= 0) end = Math.min(end, size);
            partEnd = end;
        }
        stream = http.getInputStream();
    }

    int read(byte[] data, int offset, int count) throws IOException {
        if (count == 0) return 0;
        if (position >= end) return -1;
        if (position == partEnd) next();
        int n = stream.read(data, offset, (int) Math.min(count, partEnd - position));
        if (n < 0 && end != Long.MAX_VALUE) throw new EOFException("Remote video interrupted");
        if (n > 0) position += n;
        return n;
    }

    @Override public void close() {
        try { if (stream != null) stream.close(); } catch (IOException ignored) {}
        if (http != null) http.disconnect();
        stream = null;
        http = null;
    }
}
