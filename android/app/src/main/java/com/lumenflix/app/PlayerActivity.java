package com.lumenflix.app;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.Toast;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlaybackException;
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.MimeTypes;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.ui.PlayerView;

import org.json.JSONObject;

import java.net.HttpURLConnection;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Play the original in Lumenflix. Server conversion requires a per-playback choice. */
@UnstableApi
public class PlayerActivity extends Activity {
    static final String X_BASE = "base", X_ID = "id", X_START = "t", X_TITLE = "title", X_DUR = "dur", X_TOKEN = "tok", X_PIN = "pin", X_CONVERT = "conv", X_SUB = "sub";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newSingleThreadExecutor();
    private ExoPlayer exo;
    private PlayerView view;
    private String base, id, token, pin;
    static final String X_UA = "agent", X_REMUX = "remux", X_READY = "ready";
    private boolean ready;   // play the phone-ready copy the NAS made in the background
    private String agent;
    private boolean canConvert, canRemux;
    private int embeddedSubtitle = -1;
    private boolean subtitleSelected;
    private String sub;   // subtitles chosen in Lumenflix (e.g. the foreign-language parts), shown here too
    private double knownDur;
    // mode: 0 = the original file, 1 = server converts the sound only, 2 = server converts the video
    private int mode = 0;
    private long offsetMs = 0;      // where a converted stream started
    private boolean checkedTracks;
    private volatile int seekGeneration;
    private long lastSaved;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        base = getIntent().getStringExtra(X_BASE);
        id = getIntent().getStringExtra(X_ID);
        token = getIntent().getStringExtra(X_TOKEN);
        pin = getIntent().getStringExtra(X_PIN);
        agent = getIntent().getStringExtra(X_UA);
        canRemux = getIntent().getBooleanExtra(X_REMUX, true);
        canConvert = getIntent().getBooleanExtra(X_CONVERT, false);
        ready = getIntent().getBooleanExtra(X_READY, false);
        sub = getIntent().getStringExtra(X_SUB);
        if (sub != null && sub.matches("e[0-9]{1,3}")) embeddedSubtitle = Integer.parseInt(sub.substring(1));
        knownDur = getIntent().getDoubleExtra(X_DUR, 0);
        if (base == null || id == null || !id.matches("[A-Za-z0-9_-]{1,64}")) { finish(); return; }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        view = new PlayerView(this);
        view.setBackgroundColor(Color.BLACK);
        view.setShowSubtitleButton(true);
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        view.setControllerShowTimeoutMs(3500);
        setContentView(view);
        hideBars();

        // For Profile 8, avoid opening the whole stream twice on non-DV displays.
        useHevc = !supportsDolbyVisionDisplay() || id.equals(getPreferences(MODE_PRIVATE).getString("lastHevc", ""));
        addStartupStatus();
        createPlayer(null);
        addQualityButton();
        addCastButton();
        String title = getIntent().getStringExtra(X_TITLE);
        if (title != null && !title.isEmpty()) setTitle(title);
        start(Math.max(0, (long) (getIntent().getDoubleExtra(X_START, 0) * 1000)));
        ui.postDelayed(saver, 10000);
    }

    private android.widget.TextView startup;
    private boolean firstFrame, background, resumeWhenVisible;
    private long waitingSince;

    private boolean supportsDolbyVisionDisplay() {
        // Some phones and TV boxes report no HDR information at all: treat that as "no Dolby Vision", never crash.
        android.view.Display display = getWindowManager().getDefaultDisplay();
        android.view.Display.HdrCapabilities hdr = display == null ? null : display.getHdrCapabilities();
        if (hdr == null || hdr.getSupportedHdrTypes() == null) return false;
        for (int type : hdr.getSupportedHdrTypes()) {
            if (type == android.view.Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION) return true;
        }
        return false;
    }

    private void addStartupStatus() {
        startup = new android.widget.TextView(this);
        startup.setTextColor(Color.WHITE);
        startup.setBackgroundColor(0xB0000000);
        startup.setPadding(24, 10, 24, 10);
        startup.setVisibility(View.GONE);
        android.widget.FrameLayout.LayoutParams layout = new android.widget.FrameLayout.LayoutParams(
                -2, -2, android.view.Gravity.TOP | android.view.Gravity.CENTER_HORIZONTAL);
        layout.topMargin = (int) (19 * getResources().getDisplayMetrics().density);
        view.addView(startup, layout);
    }

    private final Runnable updateStartup = new Runnable() {
        @Override public void run() {
            if (exo == null || isFinishing()) return;
            if (background || failure != null || !exo.getPlayWhenReady() || firstFrame) {
                startup.setVisibility(View.GONE);
                return;
            }
            long buffered = exo.getTotalBufferedDuration();
            long waited = android.os.SystemClock.elapsedRealtime() - waitingSince;
            Format video = exo.getVideoFormat();
            // Only try the compatible base layer when data is already available.
            // Slow downloads must not trigger a stream restart.
            if (waited >= 8000 && buffered >= 2500 && retryHevc(video)) return;
            String label = buffered == 0 ? "Waiting for video…" :
                    "Buffered " + (buffered / 1000) + " s · Opening video…";
            if (waited >= 12000 && buffered >= 2500 && video != null)
                label = "Waiting for first frame · " + video.width + "×" + video.height;
            startup.setText(label);
            startup.setVisibility(View.VISIBLE);
            ui.postDelayed(this, 1000);
        }
    };

    private void watchStartup() {
        ui.removeCallbacks(updateStartup);
        waitingSince = android.os.SystemClock.elapsedRealtime();
        startup.setVisibility(View.GONE);
        if (!firstFrame && !background) ui.postDelayed(updateStartup, 800);
    }

    private void createPlayer(String softwareMime) {
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(this)
                .setEnableDecoderFallback(true);
        if (softwareMime != null) {
            renderers.setMediaCodecSelector((mime, secure, tunneling) -> {
                java.util.List<MediaCodecInfo> codecs = new java.util.ArrayList<>(
                        MediaCodecSelector.DEFAULT.getDecoderInfos(mime, secure, tunneling));
                if (softwareMime.equals(mime) && !secure && !tunneling)
                    codecs.sort((a, b) -> Boolean.compare(b.softwareOnly, a.softwareOnly));
                return codecs;
            });
        }
        // Start with one second of media, keeping the normal larger buffer for recovery.
        androidx.media3.exoplayer.DefaultLoadControl loadControl = new androidx.media3.exoplayer.DefaultLoadControl.Builder()
                .setBufferDurationsMs(50000, 50000, 1000, 5000).build();
        exo = new ExoPlayer.Builder(this, renderers).setLoadControl(loadControl).build();
        exo.addListener(new Player.Listener() {
            @Override public void onRenderedFirstFrame() {
                firstFrame = true;
                ui.removeCallbacks(updateStartup);
                startup.setVisibility(View.GONE);
                if (mode == 0 && retriedHevc) {
                    getPreferences(MODE_PRIVATE).edit().putString("lastHevc", id).apply();
                    retriedHevc = false;
                }
            }
            @Override public void onPlayWhenReadyChanged(boolean ready, int reason) {
                if (!firstFrame) watchStartup();
            }
            @Override public void onTracksChanged(Tracks tracks) { checkTracks(tracks); }
            @Override public void onPlayerError(PlaybackException e) { fallback(e); }
            @Override public void onPlaybackStateChanged(int s) { if (s == Player.STATE_ENDED) { save(true); finish(); } }
        });
        view.setPlayer(new Wrapped(exo));
    }

    private final PlaybackQuality quality = new PlaybackQuality();
    private final java.util.concurrent.atomic.AtomicLong received = new java.util.concurrent.atomic.AtomicLong();
    private int qualityWidth, sourceWidth;
    private long originalBps;
    private boolean automatic, receivedMedia;
    private android.widget.Button qualityButton;

    private String qualityName() {
        return qualityWidth == 0 ? "Original" : qualityWidth == PlaybackQuality.HD ? "720p" : "480p";
    }

    private void updateQualityLabel() {
        if (qualityButton != null) qualityButton.setText((automatic ? "Auto · " : "") + qualityName());
    }

    private void switchQuality(int width) {
        if (qualityWidth == width || failure != null || isFinishing()) return;
        long at = position();
        boolean play = exo.getPlayWhenReady();
        qualityWidth = width;
        mode = width == 0 ? 0 : 2;
        start(at);
        if (!play) exo.pause();
        updateQualityLabel();
    }

    private final Runnable sampleQuality = new Runnable() {
        @Override public void run() {
            if (exo == null || isFinishing()) return;
            long bytes = received.getAndSet(0);
            receivedMedia |= bytes > 0;
            if (automatic && receivedMedia && !background && failure == null && exo.getPlayWhenReady()
                    && exo.getPlayerError() == null && !switchingToHevc && !exo.isPlayingAd()
                    && (knownDur * 1000 - position() > 15000)) {
                int next = quality.sample(qualityWidth, exo.getTotalBufferedDuration(),
                        exo.getPlaybackState() == Player.STATE_BUFFERING, exo.isPlaying(),
                        bytes, originalBps, sourceWidth);
                switchQuality(next);
            } else quality.resetWindow();
            ui.postDelayed(this, 1000);
        }
    };

    private void addQualityButton() {
        sourceWidth = getIntent().getIntExtra("sourceWidth", 0);
        if (!canConvert || sourceWidth <= PlaybackQuality.SD || knownDur <= 0) return;
        originalBps = (long) (8.0 * getIntent().getLongExtra("fileSize", 0) / knownDur);
        automatic = getPreferences(MODE_PRIVATE).getBoolean("autoQuality", true);
        qualityButton = new android.widget.Button(this);
        android.widget.FrameLayout.LayoutParams layout = new android.widget.FrameLayout.LayoutParams(
                -2, -2, android.view.Gravity.TOP | android.view.Gravity.START);
        layout.leftMargin = layout.topMargin = (int) (16 * getResources().getDisplayMetrics().density);
        view.addView(qualityButton, layout);
        updateQualityLabel();
        qualityButton.setOnClickListener(v -> {
            String[] labels = sourceWidth > PlaybackQuality.HD
                    ? new String[]{"Auto · adapt to connection", "Original only", "720p", "480p"}
                    : new String[]{"Auto · adapt to connection", "Original only", "480p"};
            new android.app.AlertDialog.Builder(this).setTitle("Video quality")
                    .setItems(labels, (dialog, index) -> {
                        automatic = index == 0;
                        getPreferences(MODE_PRIVATE).edit().putBoolean("autoQuality", automatic).apply();
                        quality.resetWindow();
                        if (!automatic) switchQuality(index == 1 ? 0 : labels[index].equals("720p")
                                ? PlaybackQuality.HD : PlaybackQuality.SD);
                        updateQualityLabel();
                    }).show();
        });
        ui.postDelayed(sampleQuality, 1000);
    }

    private void addCastButton() {
        android.widget.Button cast = new android.widget.Button(this);
        cast.setText("Cast to TV");
        android.widget.FrameLayout.LayoutParams params = new android.widget.FrameLayout.LayoutParams(
                -2, -2, android.view.Gravity.TOP | android.view.Gravity.END);
        params.topMargin = params.rightMargin = (int) (16 * getResources().getDisplayMetrics().density);
        view.addView(cast, params);
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) visibility -> {
            cast.setVisibility(visibility);
            if (qualityButton != null && (mode == 0 || qualityWidth > 0)) qualityButton.setVisibility(visibility);
        });
        cast.setOnClickListener(v -> chooseScreen());
    }

    private org.json.JSONArray screens() throws Exception {
        String url = base + "/api/cast/devices";
        HttpURLConnection c = Net.open(url, token, pin, 5000, new String[1]);
        if (agent != null) c.setRequestProperty("User-Agent", agent);
        try {
            String ck = android.webkit.CookieManager.getInstance().getCookie(url);
            if (ck != null) c.setRequestProperty("Cookie", ck);
            try (java.io.BufferedReader reader = new java.io.BufferedReader(
                    new java.io.InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder response = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) response.append(line);
                return new JSONObject(response.toString()).getJSONArray("devices");
            }
        } finally { c.disconnect(); }
    }

    private void chooseScreen() {
        android.widget.ArrayAdapter<String> rows = new android.widget.ArrayAdapter<>(this,
                android.R.layout.simple_list_item_1);
        java.util.List<JSONObject> devices = new java.util.ArrayList<>();
        android.app.AlertDialog picker = new android.app.AlertDialog.Builder(this)
                .setTitle("Finding screens…")
                .setAdapter(rows, (d, index) -> connectScreen(devices.get(index)))
                .setNeutralButton("Screen mirroring", (d, which) -> MainActivity.openCastSettings(this))
                .setNegativeButton("Cancel", null).show();
        Runnable refresh = new Runnable() {
            @Override public void run() {
                if (!picker.isShowing() || exo == null) return;
                bg.execute(() -> {
                    org.json.JSONArray result;
                    try { result = screens(); } catch (Exception e) { result = null; }
                    final org.json.JSONArray list = result;
                    ui.post(() -> {
                        if (!picker.isShowing() || exo == null) return;
                        devices.clear();
                        rows.clear();
                        if (list != null) for (int i = 0; i < list.length(); i++) {
                            JSONObject tv = list.optJSONObject(i);
                            if (tv == null) continue;
                            devices.add(tv);
                            String kind = tv.optString("kind");
                            rows.add(tv.optString("name") + ("system".equals(kind) ? " · Try mirroring"
                                    : "DLNA".equals(kind) ? " · DLNA" : tv.optBoolean("locked", true) ? " · Code required" : " · Connect"));
                        }
                        picker.setTitle(list == null ? "Can’t reach screens. Check your server update."
                                : devices.isEmpty() ? "Searching for TVs on home Wi-Fi…" : "Cast to TV");
                        ui.postDelayed(this, 2500);
                    });
                });
            }
        };
        refresh.run();
        picker.setOnDismissListener(d -> ui.removeCallbacks(refresh));
    }

    private void connectScreen(JSONObject tv) {
        if ("system".equals(tv.optString("kind"))) {
            MainActivity.openCastSettings(this);
            return;
        }
        boolean locked = tv.optBoolean("locked", true);
        android.widget.EditText input = new android.widget.EditText(this);
        input.setHint("6-digit TV code");
        input.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
        input.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(6)});
        android.app.AlertDialog.Builder builder = new android.app.AlertDialog.Builder(this)
                .setTitle(tv.optString("name")).setNegativeButton("Back", (d, which) -> chooseScreen())
                .setPositiveButton("Connect", null);
        if (locked) builder.setView(input);
        android.app.AlertDialog dialog = builder.show();
        dialog.getButton(-1).setOnClickListener(button -> {
            String code = input.getText().toString();
            if (locked && !code.matches("[0-9]{6}")) { input.setError("Enter six digits"); return; }
            button.setEnabled(false);
            dialog.setTitle("Connecting…");
            dialog.setCancelable(false);
            dialog.getButton(-2).setEnabled(false);
            double seconds = position() / 1000.0;
            bg.execute(() -> {
                int response = 0;
                try {
                    String data = new JSONObject().put("target", tv.getString("target"))
                            .put("code", code).put("id", id).put("t", seconds).toString();
                    response = postJson(base + "/api/cast/send", data);
                } catch (Exception ignored) {}
                final int status = response;
                ui.post(() -> {
                    if (exo == null || isFinishing()) return;
                    if (status == 200) {
                        dialog.dismiss();
                        Toast.makeText(this, "Sent to TV. Press Play there if needed.", Toast.LENGTH_LONG).show();
                        exo.pause();
                        finish();
                    } else if (locked && status == 403) {
                        dialog.setTitle(tv.optString("name"));
                        dialog.setCancelable(true);
                        dialog.getButton(-2).setEnabled(true);
                        button.setEnabled(true);
                        input.setError("Check the TV code");
                    } else {
                        dialog.dismiss();
                        Toast.makeText(this, "Couldn’t connect. Check the TV and try again.", Toast.LENGTH_LONG).show();
                        chooseScreen();
                    }
                });
            });
        });
        if (!locked) dialog.getButton(-1).performClick();
    }

    private int postJson(String url, String json) throws Exception {
        HttpURLConnection c = Net.open(url, token, pin, 11000, new String[1]);
        if (agent != null) c.setRequestProperty("User-Agent", agent);
        try {
            String ck = android.webkit.CookieManager.getInstance().getCookie(url);
            if (ck != null) c.setRequestProperty("Cookie", ck);
            c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream o = c.getOutputStream()) { o.write(bytes); }
            return c.getResponseCode();
        } finally { c.disconnect(); }
    }

    private void start(long atMs) {
        seekGeneration++;
        quality.resetWindow();
        received.set(0);
        receivedMedia = false;
        String url;
        if (mode == 0) { url = base + "/stream/" + id + (ready ? "/ready" : ""); offsetMs = 0; }
        else {
            offsetMs = atMs;
            url = base + "/stream/" + id + "/convert?t=" + (atMs / 1000.0) + "&a=0";
            if (mode == 2) url += qualityWidth > 0 ? "&full=1&auto=1&w=" + qualityWidth : "&full=1&w=1920";
        }
        checkedTracks = false;
        subtitleSelected = false;
        final String t = token, p = pin;
        MediaItem.Builder mi = new MediaItem.Builder().setUri(url);
        if (sub != null && embeddedSubtitle < 0 && mode == 0) {   // converted streams start part-way, so their subtitle times wouldn't line up
            mi.setSubtitleConfigurations(java.util.Collections.singletonList(
                new MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(base + "/subs/" + id + "/" + sub + ".vtt"))
                    .setMimeType(MimeTypes.TEXT_VTT).setLanguage("en").setSelectionFlags(C.SELECTION_FLAG_DEFAULT | C.SELECTION_FLAG_FORCED).build()));
        }
        DefaultMediaSourceFactory factory = useHevc && mode == 0
                ? new DefaultMediaSourceFactory(this, new HevcBaseLayer())
                : new DefaultMediaSourceFactory(this);
        factory.setDataSourceFactory(() -> new NetDataSource(t, p, agent, received));
        // A converted response is generated from a timestamp, not a seekable file.
        // Never let a byte retry start another ffmpeg process from the beginning.
        if (mode != 0) factory.setLoadErrorHandlingPolicy(
                new androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy(0));
        MediaSource src = factory.createMediaSource(mi.build());
        firstFrame = false;
        exo.setMediaSource(src, mode == 0 ? atMs : 0);
        exo.prepare();
        if (background) resumeWhenVisible = true;
        exo.setPlayWhenReady(!background);
        watchStartup();
    }

    /**
     * With converted sound the stream can only start at a keyframe (the server starts sound and picture there together);
     * ask where that is so the clock and subtitles line up, then start.
     */
    private void jumpTo(long ms) {
        if (mode != 1 || ms < 1000) { start(ms); return; }
        final int generation = ++seekGeneration;
        final String url = base + "/api/seekpoint/" + id + "?t=" + (ms / 1000.0);
        bg.execute(() -> {
            if (generation != seekGeneration) return;
            long at = ms;
            HttpURLConnection c = null;
            try {
                c = Net.open(url, token, pin, 6000, new String[1]);
                if (agent != null) c.setRequestProperty("User-Agent", agent);
                String ck = android.webkit.CookieManager.getInstance().getCookie(url);
                if (ck != null) c.setRequestProperty("Cookie", ck);
                if (c.getResponseCode() == 200) {
                    try (java.io.BufferedReader in = new java.io.BufferedReader(
                            new java.io.InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                        String body = in.readLine();
                        double t = new JSONObject(body).optDouble("t", -1);
                        if (t >= 0) at = (long) (t * 1000);
                    }
                }
            } catch (Exception ignored) {
                // The stream endpoint can also align the requested timestamp.
            } finally { if (c != null) c.disconnect(); }
            final long aligned = at;
            ui.post(() -> { if (exo != null && generation == seekGeneration) start(aligned); });
        });
    }

    // Never change the server stream because of a track report or an error callback.
    private boolean useHevc, switchingToHevc, retriedHevc;

    private boolean retryHevc(Format format) {
        if (mode != 0 || useHevc || !HevcBaseLayer.compatible(format)) return false;
        useHevc = switchingToHevc = retriedHevc = true;
        long at = position();
        // Leave the Media3 callback before replacing its source. A track event and
        // an error can describe the same failure, so schedule only one retry.
        ui.post(() -> {
            if (exo == null || isFinishing()) return;
            switchingToHevc = false;
            start(at);
        });
        return true;
    }

    // eN is the subtitle stream index, counting image as well as text tracks.
    // Use Media3's demuxed cues instead of waiting for a second NAS scan.
    private void selectEmbeddedSubtitle(Tracks tracks) {
        if (subtitleSelected || mode != 0 || embeddedSubtitle < 0) return;
        int index = embeddedSubtitle;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != C.TRACK_TYPE_TEXT) continue;
            if (index >= group.length) { index -= group.length; continue; }
            subtitleSelected = true;
            if (group.isTrackSupported(index) && !group.isTrackSelected(index)) {
                exo.setTrackSelectionParameters(exo.getTrackSelectionParameters().buildUpon()
                        .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), index)).build());
            }
            return;
        }
    }

    private void checkTracks(Tracks tracks) {
        selectEmbeddedSubtitle(tracks);
        if (switchingToHevc || checkedTracks || mode == 2 || tracks.getGroups().isEmpty() || failure != null) return;
        Format audio = null, video = null;
        boolean audioOK = false, videoOK = false;
        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() == C.TRACK_TYPE_AUDIO) {
                audio = group.getTrackFormat(0);
                audioOK |= group.isSupported(true) || group.isSelected();
            } else if (group.getType() == C.TRACK_TYPE_VIDEO) {
                video = group.getTrackFormat(0);
                videoOK |= group.isSupported(true) || group.isSelected();
            }
        }
        if (audio == null && video == null) return;
        checkedTracks = true;
        if (video != null && !videoOK) {
            if (retryHevc(video)) return;
            showFailure("Android found no supported video decoder for " + describe(video), canConvert ? 2 : 0);
        } else if (mode == 0 && audio != null && !audioOK) {
            showFailure("Android found no supported audio decoder for " + describe(audio), canRemux ? 1 : 0);
        }
    }

    private static String describe(Format f) {
        if (f == null) return "unknown format";
        String text = f.sampleMimeType == null ? "unknown codec" : f.sampleMimeType;
        if (f.codecs != null) text += " (" + f.codecs + ")";
        if (f.width > 0 && f.height > 0) text += " · " + f.width + "×" + f.height;
        return text;
    }

    private void fallback(PlaybackException error) {
        if (switchingToHevc || failure != null || isFinishing()) return;
        // A busy NAS or unavailable lower rendition must not strand the viewer.
        if (automatic && qualityWidth != 0) {
            automatic = false;
            ui.post(() -> {
                if (exo == null || isFinishing()) return;
                Toast.makeText(this, "Lower quality unavailable. Resuming original.", Toast.LENGTH_SHORT).show();
                switchQuality(0);
            });
            return;
        }
        Format format = error instanceof ExoPlaybackException
                ? ((ExoPlaybackException) error).rendererFormat : null;
        String mime = format == null ? null : format.sampleMimeType;
        boolean audio = MimeTypes.isAudio(mime);
        boolean video = MimeTypes.isVideo(mime);
        boolean container = error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED;
        boolean decoder = error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED
                || error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES
                || error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED
                || error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED;

        if (decoder && retryHevc(format)) return;

        // Initialization fallback is handled by Media3. A decoder can also fail
        // after starting. Try a different installed decoder once on the original.
        if (mode == 0 && error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED
                && (video || audio) && !softwareTried && hasSoftwareDecoder(mime)) {
            softwareTried = true;
            long at = position();
            ui.post(() -> {
                if (exo == null || isFinishing() || failure != null) return;
                view.setPlayer(null);
                exo.release();
                createPlayer(mime);
                start(at);
            });
            return;
        }
        int offer = 0;
        if (mode == 0 && canRemux && (container || (decoder && audio))) offer = 1;
        else if (mode < 2 && canConvert && (container || (decoder && video))) offer = 2;
        String reason = decoder || container ? "Playback failed" + (format == null ? "" : " for " + describe(format))
                : "Playback stopped. Check your connection and remote sign-in.";
        showFailure(reason + "\n" + error.getErrorCodeName(), offer);
    }

    private static boolean hasSoftwareDecoder(String mime) {
        try {
            for (MediaCodecInfo codec : MediaCodecSelector.DEFAULT.getDecoderInfos(mime, false, false))
                if (codec.softwareOnly) return true;
        } catch (MediaCodecUtil.DecoderQueryException ignored) {}
        return false;
    }

    private boolean softwareTried;
    private android.app.AlertDialog failure;

    private void showFailure(String message, int offer) {
        if (failure != null || isFinishing()) return;
        long at = position();
        exo.pause();
        if (offer != 0) message += "\n\nServer conversion is optional for this video.";
        android.app.AlertDialog.Builder prompt = new android.app.AlertDialog.Builder(this)
                .setTitle("Playback interrupted")
                .setMessage(message)
                .setPositiveButton("Retry original", (dialog, which) -> {
                    failure = null;
                    automatic = false;
                    qualityWidth = mode = 0;
                    updateQualityLabel();
                    start(at);
                })
                .setNegativeButton("Back", (dialog, which) -> finish())
                .setOnCancelListener(dialog -> finish());
        if (offer != 0) {
            prompt.setNeutralButton(offer == 1 ? "Adapt audio/container" : "Convert video", (dialog, which) -> {
                failure = null;
                automatic = false;
                qualityWidth = 0;
                if (qualityButton != null) qualityButton.setVisibility(View.GONE);
                mode = offer;
                jumpTo(at);
            });
        }
        failure = prompt.show();
    }

    private long position() { return exo == null ? 0 : (mode == 0 ? exo.getCurrentPosition() : offsetMs + exo.getCurrentPosition()); }
    private long duration() {
        if (mode == 0 && exo != null && exo.getDuration() != C.TIME_UNSET) return exo.getDuration();
        return (long) (knownDur * 1000);
    }

    // ---------- remember where you stopped (Continue watching) ----------
    private final Runnable saver = new Runnable() { @Override public void run() { save(false); ui.postDelayed(this, 10000); } };

    private void save(boolean force) {
        if (exo == null) return;
        long pos = position(), dur = duration();
        if (dur <= 0 || (!force && Math.abs(pos - lastSaved) < 9000)) return;
        lastSaved = pos;
        final String url = base + "/api/progress";
        final String json;
        try { json = new JSONObject().put("id", id).put("pos", pos / 1000.0).put("dur", dur / 1000.0).toString(); } catch (Exception e) { return; }
        bg.execute(() -> {
            try {
                postJson(url, json);
            } catch (Exception ignored) {}
        });
    }

    @Override protected void onPause() {
        background = true;
        resumeWhenVisible = exo != null && exo.getPlayWhenReady() && !firstFrame;
        if (exo != null) exo.pause();
        save(true);
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        background = false;
        hideBars();
        if (resumeWhenVisible && exo != null && failure == null) exo.play();
        resumeWhenVisible = false;
    }
    @Override protected void onDestroy() {
        seekGeneration++;
        ui.removeCallbacksAndMessages(null);
        if (exo != null) { save(true); exo.release(); exo = null; }
        bg.shutdown();
        super.onDestroy();
    }

    private void hideBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) { c.hide(WindowInsets.Type.systemBars()); c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE); }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    /**
     * While the server converts, the stream starts at the point you chose and has no length of its own.
     * This makes the player's time bar show the whole video and turns a seek into "start converting from there".
     */
    private final class Wrapped extends ForwardingPlayer {
        Wrapped(Player p) { super(p); }
        private boolean conv() { return mode != 0 && knownDur > 0; }
        @Override public long getCurrentPosition() { return conv() ? offsetMs + super.getCurrentPosition() : super.getCurrentPosition(); }
        @Override public long getContentPosition() { return getCurrentPosition(); }
        @Override public long getBufferedPosition() { return conv() ? offsetMs + super.getBufferedPosition() : super.getBufferedPosition(); }
        @Override public long getContentBufferedPosition() { return getBufferedPosition(); }
        @Override public long getDuration() { return conv() ? (long) (knownDur * 1000) : super.getDuration(); }
        @Override public long getContentDuration() { return getDuration(); }
        @Override public boolean isCurrentMediaItemSeekable() { return conv() || super.isCurrentMediaItemSeekable(); }
        @Override public boolean isCurrentMediaItemDynamic() { return !conv() && super.isCurrentMediaItemDynamic(); }
        @Override public boolean isCurrentMediaItemLive() { return !conv() && super.isCurrentMediaItemLive(); }
        @Override public boolean isCommandAvailable(int command) {
            if (conv() && (command == COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM || command == COMMAND_SEEK_BACK || command == COMMAND_SEEK_FORWARD)) return true;
            return super.isCommandAvailable(command);
        }
        @Override public Commands getAvailableCommands() {
            if (!conv()) return super.getAvailableCommands();
            return super.getAvailableCommands().buildUpon().addAll(COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, COMMAND_SEEK_BACK, COMMAND_SEEK_FORWARD).build();
        }
        @Override public Timeline getCurrentTimeline() { return conv() ? new FixedTimeline((long) (knownDur * 1_000_000)) : super.getCurrentTimeline(); }
        @Override public void seekTo(long ms) { if (conv()) restartAt(ms); else super.seekTo(ms); }
        @Override public void seekTo(int index, long ms) { if (conv()) restartAt(ms); else super.seekTo(index, ms); }
        @Override public void seekBack() { if (conv()) restartAt(getCurrentPosition() - getSeekBackIncrement()); else super.seekBack(); }
        @Override public void seekForward() { if (conv()) restartAt(getCurrentPosition() + getSeekForwardIncrement()); else super.seekForward(); }
        private void restartAt(long ms) { jumpTo(Math.max(0, Math.min(ms, (long) (knownDur * 1000) - 2000))); }
    }

    /** A one-item timeline of a known length, used only while the server converts. */
    private static final class FixedTimeline extends Timeline {
        private final long durUs;
        private static final Object UID = new Object();
        FixedTimeline(long durUs) { this.durUs = durUs; }
        @Override public int getWindowCount() { return 1; }
        @Override public Window getWindow(int i, Window w, long defaultPositionProjectionUs) {
            return w.set(UID, MediaItem.EMPTY, null, C.TIME_UNSET, C.TIME_UNSET, C.TIME_UNSET, true, false, null, 0, durUs, 0, 0, 0);
        }
        @Override public int getPeriodCount() { return 1; }
        @Override public Period getPeriod(int i, Period p, boolean setIds) { return p.set(UID, UID, 0, durUs, 0); }
        @Override public int getIndexOfPeriod(Object uid) { return UID.equals(uid) ? 0 : C.INDEX_UNSET; }
        @Override public Object getUidOfPeriod(int i) { return UID; }
    }
}
