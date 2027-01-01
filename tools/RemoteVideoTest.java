package com.lumenflix.app;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

// Compile with RemoteVideo.java using a desktop JDK and run with -ea.
public final class RemoteVideoTest {
    public static void main(String[] args) throws Exception {
        byte[] file = new byte[5000123];
        new Random(123).nextBytes(file);
        java.util.List<Integer> lengths = new java.util.concurrent.CopyOnWriteArrayList<>();
        AtomicInteger requests = new AtomicInteger();
        java.util.concurrent.CountDownLatch firstRead = new java.util.concurrent.CountDownLatch(1);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            try {
                requests.incrementAndGet();
                String path = exchange.getRequestURI().getPath();
                if (path.equals("/progressive")) {
                    exchange.getResponseHeaders().set("Content-Range", "bytes 0-524287/" + file.length);
                    exchange.sendResponseHeaders(206, 524288);
                    exchange.getResponseBody().write(file, 0, 4096);
                    exchange.getResponseBody().flush();
                    try {
                        if (firstRead.await(5, java.util.concurrent.TimeUnit.SECONDS))
                            exchange.getResponseBody().write(file, 4096, 524288 - 4096);
                    } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                    return;
                }
                if (path.equals("/login")) {
                    exchange.getResponseHeaders().set("Content-Type", "text/html");
                    exchange.sendResponseHeaders(200, -1);
                    return;
                }
                if (path.equals("/ignored")) { exchange.sendResponseHeaders(200, -1); return; }
                String[] range = exchange.getRequestHeaders().getFirst("Range").substring(6).split("-");
                int start = Integer.parseInt(range[0]);
                lengths.add(Integer.parseInt(range[1]) - start + 1);
                int end = Math.min(file.length - 1, Math.min(start + 999999, Integer.parseInt(range[1])));
                int count = end - start + 1;
                exchange.getResponseHeaders().set("Content-Range", "bytes " + start + "-" + end + "/" + file.length);
                if (path.equals("/cut")) count /= 2;
                exchange.sendResponseHeaders(206, count);
                exchange.getResponseBody().write(file, start, count);
            } finally { exchange.close(); }
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        try {
            for (String path : List.of("/movie", "/login", "/ignored", "/cut")) {
                try (RemoteVideo source = new RemoteVideo(() -> (HttpURLConnection) new URL(base + path).openConnection())) {
                    try {
                        long size = source.open(71, -1);
                        ByteArrayOutputStream data = new ByteArrayOutputStream();
                        byte[] buffer = new byte[8192];
                        int n;
                        while ((n = source.read(buffer, 0, buffer.length)) != -1) data.write(buffer, 0, n);
                        assert path.equals("/movie");
                        assert lengths.get(0) == 512 * 1024;
                        assert lengths.get(1) == 4 * 1024 * 1024;
                        assert size == file.length - 71 && requests.get() == 6;
                        assert Arrays.equals(data.toByteArray(), Arrays.copyOfRange(file, 71, file.length));
                    } catch (IOException e) {
                        assert !path.equals("/movie") : e;
                        if (path.equals("/cut")) assert e instanceof EOFException;
                    }
                }
            }
            // The server withholds the rest until the client has consumed the first bytes.
            try (RemoteVideo source = new RemoteVideo(() -> (HttpURLConnection) new URL(base + "/progressive").openConnection())) {
                long size = source.open(0, -1);
                assert size == file.length;
                byte[] bytes = new byte[8192];
                int n = source.read(bytes, 0, bytes.length);
                assert n > 0 && n <= 4096;
                firstRead.countDown();
                int count = n;
                while (count < 524288) {
                    n = source.read(bytes, 0, bytes.length);
                    assert n > 0;
                    count += n;
                }
            }
            System.out.println("Progressive first read, remote video ranges, sign-in response, ignored seek and early EOF passed");
        } finally { server.stop(0); }
    }
}
