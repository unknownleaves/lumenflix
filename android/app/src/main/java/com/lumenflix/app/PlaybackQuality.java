package com.lumenflix.app;

/** One sample a second. Prefer the original and avoid repeated changes near a threshold. */
final class PlaybackQuality {
    static final int ORIGINAL = 0, HD = 1280, SD = 854;
    private int age, low, healthy, fastSamples;
    private long previousBuffer = -1;
    private int recovery = 35;

    void resetWindow() {
        age = low = healthy = fastSamples = 0;
        previousBuffer = -1;
    }

    int sample(int width, long bufferMs, boolean buffering, boolean playing,
               long bytes, long originalBps, int sourceWidth) {
        age++;
        boolean draining = previousBuffer >= 0 && previousBuffer - bufferMs > 200;
        previousBuffer = bufferMs;
        boolean starved = buffering && bufferMs < 1000;
        if (starved || (playing && draining && bufferMs < 4500)) low++;
        else if (bufferMs > 5000 || playing) low = 0;
        // Never downgrade solely because a decoder is still preparing a buffered frame.
        if (low >= (starved ? 3 : 2) && age >= (width == ORIGINAL ? 5 : 9)) {
            int lower = width == ORIGINAL && sourceWidth > HD ? HD : SD;
            long cost = lower == HD ? 2800000 : 1250000;
            if (width != SD && sourceWidth > lower && (originalBps == 0 || originalBps > cost)) {
                if (age < 20 && recovery < 140) recovery *= 2;
                resetWindow();
                return lower;
            }
        }
        if (width == ORIGINAL) return width;
        int higher = width == SD && sourceWidth > HD && originalBps > 2800000 ? HD : ORIGINAL;
        long needed = higher == HD ? 2800000 : originalBps;
        if (!playing || bufferMs < 12000) healthy = 0;
        else healthy++;
        // Require both a reserve and evidence of throughput above the next quality.
        if (needed > 0 && bytes * 8 > needed * 1.35) fastSamples++;
        else if (bytes > 0 || buffering) fastSamples = 0;
        if (healthy >= 8 && age >= recovery && fastSamples >= 3 && bytes > 0) {
            resetWindow();
            return higher;
        }
        return width;
    }
}
