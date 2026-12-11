// lf-translate: finds the parts of a soundtrack that are NOT in English and writes English subtitles for just
// those parts, using whisper.cpp on the NAS's own processor (nothing leaves the NAS).
//
//   ffmpeg -i movie.mkv -map 0:a:0 -ac 1 -ar 16000 -f s16le - | lf-translate MODEL THREADS
//
// Reads 16 kHz mono 16-bit audio on stdin, writes one JSON object per line on stdout:
//   {"p":123.4}                                    progress, seconds of audio checked
//   {"s":61.20,"e":64.80,"l":"es","t":"Where is he?"}  a translated line (seconds from the start)
// Exit code 0 when done; 2 = model could not be loaded.
#include "whisper.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define SR 16000
#define WIN_S 12                 // language check every 12 seconds of audio
#define MAX_RUN_S 28             // translate at most this much in one go (whisper works on 30 s at a time)

static void json_str(const char *s) {
    putchar('"');
    for (; *s; s++) {
        unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') { putchar('\\'); putchar(c); }
        else if (c == '\n' || c == '\r' || c == '\t') putchar(' ');
        else if (c < 0x20) continue;
        else putchar(c);
    }
    putchar('"');
}

// Skip lines that are only sound descriptions or punctuation ("[Music]", "(laughs)", "...").
static int worth_showing(const char *t) {
    while (*t == ' ') t++;
    if (!*t) return 0;
    if (*t == '[' || *t == '(' || *t == '*' || *t == '\xe2') {   // \xe2 = start of a music note symbol
        size_t n = strlen(t);
        char last = t[n - 1];
        if (last == ']' || last == ')' || last == '*' || (unsigned char)last >= 0x80) return 0;
    }
    for (; *t; t++) if ((unsigned char)*t >= 0x80 || (*t >= 'A' && *t <= 'Z') || (*t >= 'a' && *t <= 'z') || (*t >= '0' && *t <= '9')) return 1;
    return 0;
}

static float rms(const float *x, int n) {
    double s = 0; for (int i = 0; i < n; i++) s += (double)x[i] * x[i];
    return n ? (float)sqrt(s / n) : 0.f;
}

static void quiet_log(enum ggml_log_level level, const char *text, void *user) { (void)level; (void)text; (void)user; }

static int translate(struct whisper_context *ctx, int threads, const char *lang, const float *pcm, int n, double start_s) {
    struct whisper_full_params wp = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    wp.n_threads = threads;
    wp.translate = true;
    wp.language = lang;
    wp.detect_language = false;
    wp.no_context = true;
    wp.no_timestamps = false;
    wp.print_progress = false; wp.print_realtime = false; wp.print_special = false; wp.print_timestamps = false;
    wp.suppress_blank = true;
    wp.suppress_nst = true;
    wp.beam_search.beam_size = 3;
    if (whisper_full(ctx, wp, pcm, n) != 0) return -1;
    int segs = whisper_full_n_segments(ctx), shown = 0;
    for (int i = 0; i < segs; i++) {
        const char *t = whisper_full_get_segment_text(ctx, i);
        if (whisper_full_get_segment_no_speech_prob(ctx, i) > 0.6f || !worth_showing(t)) continue;
        double s = start_s + whisper_full_get_segment_t0(ctx, i) / 100.0, e = start_s + whisper_full_get_segment_t1(ctx, i) / 100.0;
        if (e <= s) e = s + 1.5;
        printf("{\"s\":%.2f,\"e\":%.2f,\"l\":", s, e); json_str(lang); printf(",\"t\":");
        while (*t == ' ') t++;
        json_str(t); printf("}\n");
        shown++;
    }
    fflush(stdout);
    return shown;
}

int main(int argc, char **argv) {
    if (argc < 3) { fprintf(stderr, "usage: lf-translate MODEL THREADS < audio.s16le\n"); return 1; }
    int threads = atoi(argv[2]); if (threads < 1) threads = 1; if (threads > 16) threads = 16;
    whisper_log_set(quiet_log, NULL);
    struct whisper_context_params cp = whisper_context_default_params();
    cp.use_gpu = false;
    struct whisper_context *ctx = whisper_init_from_file_with_params(argv[1], cp);
    if (!ctx) { fprintf(stderr, "could not load the speech model\n"); return 2; }
    if (!whisper_is_multilingual(ctx)) { fprintf(stderr, "the speech model must be a multilingual one (not .en)\n"); return 2; }

    const int win = WIN_S * SR, max_run = MAX_RUN_S * SR, nl = whisper_lang_max_id() + 1, en = whisper_lang_id("en");
    short *raw = malloc(sizeof(short) * win);
    float *buf = malloc(sizeof(float) * win);
    float *run = malloc(sizeof(float) * (max_run + win));
    float *probs = malloc(sizeof(float) * nl);
    if (!raw || !buf || !run || !probs) return 1;
    int run_n = 0; double run_start = 0, pos = 0; char run_lang[8] = "";

    for (;;) {
        size_t got = fread(raw, sizeof(short), win, stdin);
        if (got == 0) break;
        for (size_t i = 0; i < got; i++) buf[i] = raw[i] / 32768.0f;
        int n = (int)got;
        int foreign = 0; char lang[8] = "";
        if (n > SR && rms(buf, n) > 0.008f && whisper_pcm_to_mel(ctx, buf, n, threads) == 0) {
            int id = whisper_lang_auto_detect(ctx, 0, threads, probs);
            // Only clearly not-English speech: avoids treating music, shouting or accents as another language.
            if (id >= 0 && id != en && probs[id] >= 0.55f && probs[en] < 0.2f) {
                foreign = 1;
                snprintf(lang, sizeof lang, "%s", whisper_lang_str(id));
            }
        }
        // Group neighbouring foreign-language stretches in the same language, so sentences stay whole.
        if (run_n && (!foreign || strcmp(lang, run_lang) != 0 || run_n + n > max_run)) {
            translate(ctx, threads, run_lang, run, run_n, run_start);
            run_n = 0;
        }
        if (foreign) {
            if (!run_n) { run_start = pos; snprintf(run_lang, sizeof run_lang, "%s", lang); }
            memcpy(run + run_n, buf, sizeof(float) * n); run_n += n;
        }
        pos += (double)n / SR;
        printf("{\"p\":%.1f}\n", pos); fflush(stdout);
        if ((int)got < win) break;
    }
    if (run_n) translate(ctx, threads, run_lang, run, run_n, run_start);
    whisper_free(ctx);
    free(raw); free(buf); free(run); free(probs);
    return 0;
}
