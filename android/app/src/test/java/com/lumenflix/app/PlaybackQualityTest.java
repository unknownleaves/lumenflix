package com.lumenflix.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class PlaybackQualityTest {
    private final PlaybackQuality policy = new PlaybackQuality();
    private int width;

    private void tick(long buffer, boolean loading, long bytes) {
        width = policy.sample(width, buffer, loading, !loading, bytes, 24000000, 3840);
    }

    @Test public void steadyConnectionAndBufferedDecoderStayOriginal() {
        for (int i = 0; i < 120; i++) tick(16000, false, 5000000);
        for (int i = 0; i < 20; i++) tick(6000, true, 0);
        assertEquals(0, width);
    }

    @Test public void shortDipDoesNotChangeQuality() {
        for (int i = 0; i < 20; i++) tick(12000, false, 5000000);
        tick(200, true, 0);
        tick(300, true, 0);
        tick(7000, false, 5000000);
        assertEquals(0, width);
    }

    @Test public void sustainedShortageStepsDownThenRecovers() {
        for (int i = 0; i < 25; i++) tick(9000, false, 5000000);
        tick(4200, false, 10000);
        tick(3300, false, 10000);
        assertEquals(1280, width);
        for (int i = 0; i < 10; i++) tick(100, true, 3000);
        assertEquals(854, width);
        for (int i = 0; i < 90; i++) tick(18000, false, 600000);
        assertEquals(1280, width);
        for (int i = 0; i < 90; i++) tick(18000, false, 6000000);
        assertEquals(0, width);
    }
}
