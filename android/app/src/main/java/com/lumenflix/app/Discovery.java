package com.lumenflix.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;

import org.json.JSONObject;

import java.net.Inet4Address;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Finds a Lumenflix server on your home Wi-Fi by asking each address "are you Lumenflix?". */
final class Discovery {
    static final class Found { String ip, id, name; int https, http; }

    /** True when the phone is on Wi-Fi or wired network (never scans over mobile data). */
    static boolean onHomeNetwork(Context ctx) {
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        Network n = cm.getActiveNetwork();
        NetworkCapabilities nc = n == null ? null : cm.getNetworkCapabilities(n);
        return nc != null && (nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET));
    }

    /** Ask one address. Returns null if it isn't a Lumenflix server (or isn't the one we expect). */
    static Found hello(String ip, int port, String expectId) {
        if (!Net.isPrivateIp(ip)) return null;
        try {
            Net.Resp r = Net.get("http://" + ip + ":" + port + "/api/hello", null, null, 700);
            if (r.code != 200) return null;
            JSONObject j = r.json();
            if (!"lumenflix".equals(j.optString("app"))) return null;
            Found f = new Found();
            f.ip = ip; f.id = j.optString("id"); f.name = j.optString("name", "Lumenflix");
            f.http = j.optInt("http", port); f.https = j.optInt("https", 0);
            if (expectId != null && !expectId.isEmpty() && !expectId.equals(f.id)) return null;
            return f;
        } catch (Exception e) { return null; }
    }

    /** Scan this Wi-Fi network (the /24 around the phone's address). Tries remembered addresses first. */
    static Found scan(Context ctx, List<String> known, int port, String expectId) {
        if (!onHomeNetwork(ctx)) return null;
        for (String ip : known) { Found f = hello(ip, port, expectId); if (f != null) return f; }
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        LinkProperties lp = cm.getLinkProperties(cm.getActiveNetwork());
        if (lp == null) return null;
        List<String> targets = new ArrayList<>();
        for (LinkAddress la : lp.getLinkAddresses()) {
            if (!(la.getAddress() instanceof Inet4Address) || !Net.isPrivateIp(la.getAddress().getHostAddress())) continue;
            String me = la.getAddress().getHostAddress();
            String base = me.substring(0, me.lastIndexOf('.') + 1);
            for (int i = 1; i < 255; i++) { String ip = base + i; if (!ip.equals(me) && !targets.contains(ip)) targets.add(ip); }
        }
        if (targets.isEmpty()) return null;
        ExecutorService pool = Executors.newFixedThreadPool(48);
        try {
            List<Callable<Found>> jobs = new ArrayList<>();
            for (final String ip : targets) jobs.add(() -> { Found f = hello(ip, port, expectId); if (f == null) throw new Exception("no"); return f; });
            return pool.invokeAny(jobs, 25, TimeUnit.SECONDS);
        } catch (Exception e) {
            return null;
        } finally { pool.shutdownNow(); }
    }
}
