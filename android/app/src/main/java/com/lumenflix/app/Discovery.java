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

    /** What the last search covered, shown on the "not found" screen. */
    static volatile String lastSearched = "";

    /**
     * Search the home network(s) this phone is on: every Wi-Fi or wired network (VPNs skipped, so a VPN app
     * doesn't hide your home network), using the network's real size up to 1,024 addresses. Remembered addresses first.
     */
    static Found scan(Context ctx, List<String> known, int port, String expectId) {
        lastSearched = "";
        if (!onHomeNetwork(ctx)) return null;
        for (String ip : known) { Found f = hello(ip, port, expectId); if (f != null) return f; }
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        List<String> targets = new ArrayList<>(), ranges = new ArrayList<>();
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities nc = cm.getNetworkCapabilities(n);
            if (nc == null || nc.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
            if (!nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) continue;
            LinkProperties lp = cm.getLinkProperties(n);
            if (lp == null) continue;
            for (LinkAddress la : lp.getLinkAddresses()) {
                if (!(la.getAddress() instanceof Inet4Address)) continue;
                String me = la.getAddress().getHostAddress();
                if (!Net.isPrivateIp(me)) continue;
                int prefix = Math.max(22, Math.min(30, la.getPrefixLength()));
                byte[] b = la.getAddress().getAddress();
                int ip = ((b[0] & 255) << 24) | ((b[1] & 255) << 16) | ((b[2] & 255) << 8) | (b[3] & 255);
                int mask = prefix == 0 ? 0 : -1 << (32 - prefix), first = (ip & mask) + 1, last = (ip | ~mask) - 1;
                ranges.add(str(first) + " – " + str(last));
                // nearest addresses first, so a NAS close to the phone's own address is found quickly
                List<String> mine = new ArrayList<>();
                for (int a = first; a <= last; a++) if (a != ip) mine.add(str(a));
                final int me32 = ip;
                mine.sort((x, y) -> Integer.compare(Math.abs(toInt(x) - me32), Math.abs(toInt(y) - me32)));
                for (String t : mine) if (!targets.contains(t)) targets.add(t);
            }
        }
        lastSearched = ranges.isEmpty() ? "no home network address found on this phone" : String.join(", ", ranges);
        if (targets.isEmpty()) return null;
        ExecutorService pool = Executors.newFixedThreadPool(64);
        try {
            List<Callable<Found>> jobs = new ArrayList<>();
            for (final String t : targets) jobs.add(() -> { Found f = hello(t, port, expectId); if (f == null) throw new Exception("no"); return f; });
            return pool.invokeAny(jobs, 40, TimeUnit.SECONDS);
        } catch (Exception e) {
            return null;
        } finally { pool.shutdownNow(); }
    }

    private static String str(int a) { return ((a >>> 24) & 255) + "." + ((a >>> 16) & 255) + "." + ((a >>> 8) & 255) + "." + (a & 255); }
    private static int toInt(String s) { String[] p = s.split("\\."); return (Integer.parseInt(p[0]) << 24) | (Integer.parseInt(p[1]) << 16) | (Integer.parseInt(p[2]) << 8) | Integer.parseInt(p[3]); }
}
