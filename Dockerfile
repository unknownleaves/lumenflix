# Lumenflix — small image: Node on Alpine, plus ffmpeg for audio conversion, thumbnails and file info,
# and a small speech tool (whisper.cpp) that writes English subtitles for foreign-language parts of a movie.
# To build without ffmpeg (direct play only, smallest possible): docker build --build-arg WITH_FFMPEG=0 .

# ---- build the speech tool (whisper.cpp v1.9.6, pinned to its exact commit) ----
FROM node:22-alpine AS speech
ARG TARGETARCH
ARG WHISPER_COMMIT=96ec4d9823e9d0211944172da35f9f29134af990
RUN apk add --no-cache build-base cmake git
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

# ---- the app ----
FROM node:22-alpine
ARG WITH_FFMPEG=1
# apk upgrade: start from the latest security fixes every build
RUN apk upgrade --no-cache && apk add --no-cache openssl && if [ "$WITH_FFMPEG" = "1" ]; then apk add --no-cache ffmpeg tesseract-ocr tesseract-ocr-data-eng; \
      if [ "$(apk --print-arch)" = "x86_64" ]; then apk add --no-cache intel-media-driver libva-utils || true; fi; fi
COPY --from=speech /lf-translate /usr/local/bin/lf-translate
WORKDIR /app
COPY server ./server
COPY public ./public
COPY package.json ./
ENV NODE_ENV=production PORT=8787 HTTPS_PORT=8443 DATA_DIR=/data MEDIA_DIR=/media HOME=/tmp
# 8787 = normal address · 8443 = secure address (needed for VR headsets and phone motion)
EXPOSE 8787 8443
VOLUME ["/data"]
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:8787/api/hello >/dev/null || exit 1
# Cap Node's memory use; Lumenflix normally sits around 60-90 MB.
CMD ["node", "--max-old-space-size=192", "server/server.js"]
