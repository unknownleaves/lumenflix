package com.lumenflix.app;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorInput;
import androidx.media3.extractor.ExtractorOutput;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.ForwardingTrackOutput;
import androidx.media3.extractor.PositionHolder;
import androidx.media3.extractor.SeekMap;
import androidx.media3.extractor.SniffFailure;
import androidx.media3.extractor.TrackOutput;
import java.io.IOException;
import java.util.List;
import java.util.Map;

/** On a failed Profile 8 decode, let Android decode the backward-compatible HEVC picture. */
@UnstableApi
final class HevcBaseLayer implements ExtractorsFactory {
    private final DefaultExtractorsFactory defaults = new DefaultExtractorsFactory();

    static boolean compatible(Format f) {
        // Media3's DolbyVisionConfig reports profile 8 as hev1.08.xx. A regular
        // HEVC stream also uses hev1, so the Dolby Vision MIME check matters.
        return f != null && MimeTypes.VIDEO_DOLBY_VISION.equals(f.sampleMimeType)
                && f.drmInitData == null && f.codecs != null
                && f.codecs.matches("(hev1|hvc1|dvhe|dvh1)\\.08\\.[0-9]{2}");
    }

    static Format asHevc(Format f) {
        // Keep the HEVC initialization bytes, dimensions, timing and color info.
        // The Dolby Vision codec string must not be parsed as an HEVC profile.
        return compatible(f) ? f.buildUpon().setSampleMimeType(MimeTypes.VIDEO_H265)
                .setCodecs(null).build() : f;
    }

    @Override public Extractor[] createExtractors() {
        return wrap(defaults.createExtractors());
    }

    @Override public Extractor[] createExtractors(Uri uri, Map<String, List<String>> headers) {
        return wrap(defaults.createExtractors(uri, headers));
    }

    private static Extractor[] wrap(Extractor[] extractors) {
        for (int i = 0; i < extractors.length; i++) extractors[i] = new Adapter(extractors[i]);
        return extractors;
    }

    private static final class Adapter implements Extractor {
        private final Extractor source;
        Adapter(Extractor source) { this.source = source; }

        @Override public void init(ExtractorOutput output) {
            source.init(new ExtractorOutput() {
                @Override public TrackOutput track(int id, int type) {
                    TrackOutput track = output.track(id, type);
                    if (type != C.TRACK_TYPE_VIDEO) return track;
                    return new ForwardingTrackOutput(track) {
                        @Override public void format(Format format) { super.format(asHevc(format)); }
                    };
                }
                @Override public void endTracks() { output.endTracks(); }
                @Override public void seekMap(SeekMap map) { output.seekMap(map); }
            });
        }
        @Override public boolean sniff(ExtractorInput input) throws IOException { return source.sniff(input); }
        @Override public List<SniffFailure> getSniffFailureDetails() { return source.getSniffFailureDetails(); }
        @Override public Extractor getUnderlyingImplementation() { return source.getUnderlyingImplementation(); }
        @Override public int read(ExtractorInput input, PositionHolder seek) throws IOException { return source.read(input, seek); }
        @Override public void seek(long position, long timeUs) { source.seek(position, timeUs); }
        @Override public void release() { source.release(); }
    }
}
