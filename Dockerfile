# Lumenflix — small image: Node on Alpine, plus ffmpeg for audio conversion, thumbnails and file info.
# To build without ffmpeg (direct play only, smallest possible): docker build --build-arg WITH_FFMPEG=0 .
FROM node:22-alpine
ARG WITH_FFMPEG=1
# apk upgrade: start from the latest security fixes every build
RUN apk upgrade --no-cache && apk add --no-cache openssl && if [ "$WITH_FFMPEG" = "1" ]; then apk add --no-cache ffmpeg; \
      if [ "$(apk --print-arch)" = "x86_64" ]; then apk add --no-cache intel-media-driver libva-utils || true; fi; fi
WORKDIR /app
COPY server ./server
COPY public ./public
COPY package.json ./
ENV NODE_ENV=production PORT=8787 HTTPS_PORT=8443 DATA_DIR=/data MEDIA_DIR=/media HOME=/tmp
# 8787 = normal address · 8443 = secure address (needed for VR headsets and phone motion)
EXPOSE 8787 8443
VOLUME ["/data"]
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:8787/api/state >/dev/null || exit 1
# Cap Node's memory use; Lumenflix normally sits around 60-90 MB.
CMD ["node", "--max-old-space-size=192", "server/server.js"]
