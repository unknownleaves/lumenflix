# Lumenflix — Node on Debian (slim), plus Jellyfin's ffmpeg build, which can use the NAS's video engine:
# Rockchip RK3588 (e.g. UGREEN DH4300 Plus) and Intel Quick Sync. Also a small speech tool (whisper.cpp) that writes
# English subtitles for foreign-language parts of a movie.
# To build without ffmpeg (direct play only, smallest possible): docker build --build-arg WITH_FFMPEG=0 .

# ---- build the speech tool (whisper.cpp v1.9.6, pinned to its exact commit) ----
FROM node:22-bookworm AS speech
ARG TARGETARCH
ARG WHISPER_COMMIT=96ec4d9823e9d0211944172da35f9f29134af990
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /w
RUN git init -q . && git fetch -q --depth 1 https://github.com/ggml-org/whisper.cpp "$WHISPER_COMMIT" && git checkout -q FETCH_HEAD
# Built for the processors NAS boxes use: arm64 = Cortex-A76 class (e.g. Rockchip RK3588), amd64 = AVX2 (2015+ Intel/AMD).
RUN if [ "$TARGETARCH" = "arm64" ]; then CPU="-DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+fp16"; \
    else CPU="-DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON"; fi; \
    cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
      -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF $CPU \
    && cmake --build build -j"$(nproc)" --target whisper
COPY tools/lf-translate.c /w/lf-translate.c
RUN gcc -O2 -c lf-translate.c -Iinclude -Iggml/include -o lf.o \
    && g++ lf.o build/src/libwhisper.a build/ggml/src/libggml.a build/ggml/src/libggml-cpu.a build/ggml/src/libggml-base.a -lpthread -lm -o /lf-translate \
    && strip /lf-translate

# ---- ffmpeg: Jellyfin's portable build (Rockchip MPP + RGA on arm64, VAAPI/QSV on amd64), pinned by SHA-256 ----
FROM debian:bookworm-slim AS ffmpeg
ARG TARGETARCH
ARG JFF=8.1.3-2
ARG SHA_ARM64=6522585818059cc886363fb1dee86ac9b8579fec3b914337fb92974ef9eb9884
ARG SHA_AMD64=1df84d04c4322902dba81c290508cdf3d89524d210b9fe03154bea6c4e3bfbb6
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates xz-utils && rm -rf /var/lib/apt/lists/*
RUN set -e; if [ "$TARGETARCH" = "arm64" ]; then A=linuxarm64; S="$SHA_ARM64"; else A=linux64; S="$SHA_AMD64"; fi; \
    F="jellyfin-ffmpeg_${JFF}_portable_${A}-gpl.tar.xz"; \
    curl -fsSL --proto '=https' --tlsv1.2 -o "/tmp/$F" "https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v${JFF}/$F"; \
    echo "$S  /tmp/$F" | sha256sum -c -; \
    mkdir -p /x /ff && tar -xJf "/tmp/$F" -C /x && find /x -maxdepth 3 -type f \( -name ffmpeg -o -name ffprobe \) -exec mv {} /ff/ \; && test -x /ff/ffmpeg && test -x /ff/ffprobe

# ---- the app ----
FROM node:22-bookworm-slim
ARG WITH_FFMPEG=1
# upgrade: start from the latest security fixes every build
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl ca-certificates \
    && if [ "$WITH_FFMPEG" = "1" ]; then apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng; fi \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ffmpeg /ff/ffmpeg /ff/ffprobe /usr/local/bin/
RUN if [ "$WITH_FFMPEG" != "1" ]; then rm -f /usr/local/bin/ffmpeg /usr/local/bin/ffprobe; else ffmpeg -hide_banner -encoders | grep -E "rkmpp|vaapi|libx264" || true; fi
COPY --from=speech /lf-translate /usr/local/bin/lf-translate
WORKDIR /app
COPY server ./server
COPY public ./public
COPY package.json ./
ENV NODE_ENV=production PORT=8787 HTTPS_PORT=8443 DATA_DIR=/data MEDIA_DIR=/media HOME=/tmp
# 8787 = normal address · 8443 = secure address (needed for VR headsets and phone motion)
EXPOSE 8787 8443
VOLUME ["/data"]
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:8787/api/hello').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Cap Node's memory use; Lumenflix normally sits around 60-90 MB.
CMD ["node", "--max-old-space-size=192", "server/server.js"]
