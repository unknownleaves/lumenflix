package com.lumenflix.app;

import androidx.media3.common.Format;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.ParsableByteArray;
import androidx.media3.extractor.DolbyVisionConfig;
import java.util.Collections;
import org.junit.Test;
import static org.junit.Assert.*;

public class HevcBaseLayerTest {
    @Test public void profileEightKeepsOriginalPictureAndInitialization() {
        DolbyVisionConfig config = DolbyVisionConfig.parse(new ParsableByteArray(new byte[]{1, 0, 16, 48}));
        assertEquals("hev1.08.06", config.codecs);
        byte[] data = {0, 0, 0, 1, 64, 1};
        Format original = new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION)
                .setCodecs(config.codecs).setWidth(3840).setHeight(1744)
                .setInitializationData(Collections.singletonList(data)).build();
        Format result = HevcBaseLayer.asHevc(original);
        assertEquals("video/hevc", result.sampleMimeType);
        assertNull(result.codecs);
        assertEquals(3840, result.width);
        assertEquals(1744, result.height);
        assertArrayEquals(data, result.initializationData.get(0));
        assertFalse(HevcBaseLayer.compatible(result));
    }

    @Test public void unrelatedAndUnknownFormatsPassThrough() {
        for (String codec : new String[]{"dvhe.05.06", "dvhe.07.06", "avc3.09.06", null}) {
            Format f = new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_DOLBY_VISION).setCodecs(codec).build();
            assertSame(f, HevcBaseLayer.asHevc(f));
        }
        Format hevc = new Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H265).setCodecs("hev1.08.06").build();
        assertSame(hevc, HevcBaseLayer.asHevc(hevc));
    }
}
