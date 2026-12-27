#!/bin/sh
# Plays sample MP4, MKV and AVI files through a running Lumenflix image the way a phone would, and shows what
# ffmpeg made of each (or why it failed). Used by the "Playback test" GitHub workflow; safe to run by hand:
#   tools/playback-test.sh ghcr.io/unknownleaves/lumenflix:latest [linux/arm64]
set -u
IMG="$1"; PLAT="${2:-linux/amd64}"
W=$(mktemp -d); mkdir -p "$W/media/movies" "$W/data"; chmod -R 777 "$W"
FF="docker run --rm --platform $PLAT --entrypoint ffmpeg -v $W/media/movies:/m $IMG -hide_banner -v error -y"
echo "== making sample files ($PLAT)"
$FF -f lavfi -i testsrc2=s=1280x720:r=24:d=40 -f lavfi -i sine=d=40 -c:v mpeg4 -vtag XVID -q:v 4 -c:a libmp3lame -b:a 128k "/m/Xvid Film (1999).avi" || echo "could not make AVI"
$FF -f lavfi -i testsrc2=s=1920x1080:r=24:d=40 -f lavfi -i "sine=f=300:d=40" -f lavfi -i "sine=f=500:d=40" -filter_complex "[1][2][1][2][1][2]amerge=inputs=6,aformat=channel_layouts=5.1[a]" -map 0:v -map "[a]" -c:v libx264 -preset ultrafast -c:a ac3 "/m/Surround Film (2020).mkv" || echo "could not make MKV"
$FF -f lavfi -i testsrc2=s=1920x1080:r=24:d=40 -f lavfi -i sine=d=40 -c:v libx265 -preset ultrafast -pix_fmt yuv420p10le -c:a aac "/m/HEVC Film (2022).mp4" || echo "could not make HEVC"
$FF -f lavfi -i testsrc2=s=1280x720:r=24:d=40 -f lavfi -i sine=d=40 -c:v libx264 -preset ultrafast -c:a aac "/m/Plain Film (2021).mp4" || echo "could not make MP4"
ls -la "$W/media/movies"

echo "== starting Lumenflix"
docker run -d --name lf --platform "$PLAT" -p 8787:8787 -e LIBRARIES="Movies=movies:/media/movies" -v "$W/media:/media:ro" -v "$W/data:/data" "$IMG" >/dev/null
for i in $(seq 1 90); do curl -fs http://127.0.0.1:8787/api/hello >/dev/null && break; sleep 2; done
B=http://127.0.0.1:8787; H='-H X-Lumenflix:1 -H Content-Type:application/json'
curl -s -c "$W/ck" $H -d '{"name":"Admin","admin":true}' $B/api/profiles >/dev/null
curl -s -b "$W/ck" -X PUT $H -d '{"allowFullConvert":true,"allowRemux":true}' $B/api/settings >/dev/null
sleep 20   # scan + probe
probe() { docker run --rm --platform "$PLAT" --entrypoint ffprobe -v "$W:/w" "$IMG" -v error -show_entries stream=codec_name,width,channels:format=duration -of compact "/w/$1" 2>&1 | tr '\n' ' '; }
for q in xvid surround hevc plain; do
  ID=$(curl -s -b "$W/ck" "$B/api/search?q=$q" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).items[0].id)}catch{console.log('')}})")
  [ -z "$ID" ] && { echo "!! $q: not found in the library"; continue; }
  echo "== $q ($ID): $(curl -s -b "$W/ck" $B/api/item/$ID | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const d=JSON.parse(s);console.log(JSON.stringify(d.playback),JSON.stringify((d.audio||[]).map(a=>a.codec+'/'+a.ch)))})")"
  for mode in "remux:t=0&a=0" "remux-jump:t=20&a=0" "full:t=0&a=0&full=1&w=1920" "full-jump:t=20&a=0&full=1&w=1920" "dolby:t=0&a=0&ac=ac3,eac3"; do
    n=${mode%%:*}; qs=${mode#*:}; S=$(date +%s)
    curl -s -b "$W/ck" "$B/stream/$ID/convert?$qs" -o "$W/$q-$n.mp4" --max-time 25
    echo "   $n: $(stat -c %s "$W/$q-$n.mp4" 2>/dev/null || echo 0) bytes in $(( $(date +%s) - S ))s :: $(probe "$q-$n.mp4")"
  done
done
echo "== server log"; docker logs lf 2>&1 | tail -60
docker rm -f lf >/dev/null
