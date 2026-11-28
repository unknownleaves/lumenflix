# Lumenflix

A light, private streaming app for the videos on your UGREEN NAS. It works in any web browser: TV, phone, tablet or computer.

- **Light on resources.** It plays your files exactly as they are whenever the device can, so the NAS does almost no work. It uses about 60–90 MB of memory and has no database and no outside libraries.
- **Private.** Nothing leaves your network, there's no account, and nothing tracks you.

---

## 1. Put your videos in folders

Lumenflix reads three kinds of library. The folder names below are examples; use your own.

```
Movies/
  The Long Harbour (2024)/
    The Long Harbour (2024).mkv
    The Long Harbour (2024).en.srt      ← subtitles (optional)
    poster.jpg   fanart.jpg              ← artwork (optional)
    movie.nfo                            ← details from tinyMediaManager/Kodi (optional)
TV/
  Northbound (2023)/
    poster.jpg  fanart.jpg  tvshow.nfo   (optional)
    Season 01/
      Northbound S01E01 Pilot.mkv
      Northbound S01E02.mkv
Home Videos/
  Summer 2023/
    Beach day.mp4
```

Tips:
- Lumenflix can work out the name and year from messy filenames like `Picnic.Weather.2022.1080p.WEB-DL.mkv`.
- Subtitle files sit next to the video, for example `Movie.en.srt`, `Movie.es.sdh.srt` (`sdh`/`cc` = for deaf and hard of hearing) or `Movie.fr.forced.srt`. Subtitles inside MKV files work too.
- Ratings such as `PG-13` or `TV-14` come from `.nfo` files. **Titles without a rating are hidden from kids and teen profiles.** Home videos are always visible.
- Trailers: put `Movie-trailer.mp4` or a `trailers` folder inside the movie's folder.
- Free tools like **tinyMediaManager** can fetch posters, descriptions and ratings and save them as `.nfo` files in exactly this layout.

## 2. Install on your UGREEN NAS

1. In **App Center**, install **Docker**.
2. In **Files**, create a folder named `docker/lumenflix-app`, then upload the contents of this zip into it (`Dockerfile`, `docker-compose.yml`, `server`, `public`, …).
3. Create an empty folder named `docker/lumenflix`. Lumenflix saves profiles, settings and thumbnails here.
4. Open `docker-compose.yml` (in the Docker app or any text editor) and change the left side of each `volumes` line to your own shared folders. On UGREEN these usually start with `/volume1/`. You can find a folder's full path in Files › right-click › Properties.
5. In Docker, open **Project** (sometimes shown as **Compose**), choose **Create**, point it at the `docker/lumenflix-app` folder, and deploy. The first build downloads Node and ffmpeg, which takes a few minutes.
6. In a browser, go to **http://YOUR-NAS-IP:8787**, for example `http://192.168.1.20:8787`.
7. Create the first profile. It is the **admin**: it can add other profiles, set PINs and maturity levels, and change server settings.

> Your NAS menus may be named a little differently depending on your UGOS version. The idea stays the same: a Docker **Compose project** built from this folder.

**Update:** upload the new files over the old ones, then rebuild the project in Docker. Your profiles and history are safe in `docker/lumenflix`.

## 3. Watch on…

- **TV:** open the TV's web browser and go to the address above. Arrow keys on the remote move between items, and OK/Enter selects. You can also cast from your phone.
- **Phone or tablet:** open the address, then use *Add to Home Screen* so it opens like an app.
- **Away from home:** don't expose port 8787 to the internet. The safe way is a VPN to your home network, such as UGREEN's own remote access, Tailscale or WireGuard. If you must expose it, set `LUMENFLIX_PASSWORD` in `docker-compose.yml`.

---

## What's included

| Netflix feature | In Lumenflix |
|---|---|
| Profiles, Kids profile, PIN locks, maturity ratings | ✓ Each profile has its own list, history and ratings. Kids profiles only show titles rated 7+ and younger. |
| Home rows, Continue watching, Top 10, "Because you loved…" | ✓ Top 10 counts what *your household* finished this week. |
| Tags like New, New season, #1 in your house | ✓ |
| Title page: episodes by season, cast, More like this | ✓ |
| Player: skip intro, next episode with countdown, audio & subtitle choice, speed, picture-in-picture, cast | ✓ For **Skip intro**, mark the intro once (⋯ › "Intro starts / ends here") and it works for every episode of that show. |
| Moments (save a scene) | ✓ "Save moment" in the player. Saved moments appear in My Lumenflix. |
| Thumbs down / up / Love it | ✓ Loved titles shape your home page. |
| My Netflix hub (My List, Remind me, history) | ✓ My Lumenflix |
| New & Hot, Remind me | ✓ Anyone can **request a title**. When the file appears on the NAS, everyone who tapped *Remind me* sees a notice. |
| Search in plain words | ✓ For example "something funny under 90 minutes", "our videos from 2023" or "shows I haven't finished". It runs on your NAS, with no AI service and no internet. |
| Search by language, subtitles, audio description, captions | ✓ Search › Filters |
| Vertical clips feed on phones | ✓ Clips tab: short clips cut from your own videos, with Love, My List and Share. |
| Live TV | ✓ If you have a network TV tuner (for example an HDHomeRun), paste its channel list address in Settings. |
| Downloads | Partly: Downloads saves the original file to your device so it plays offline in your phone's player. Netflix-style in-app offline playback isn't possible from a website. |
| Ads, games, live voting | Left out. They don't fit a private family server. |

## Staying light

- **Direct play first.** The browser receives the file as-is, so the NAS only reads from disk.
- **Sound conversion** is used only when a file has Dolby/DTS sound or another track the browser can't play. It copies the picture and converts just the audio, which is cheap. You can turn it off in Settings.
- **Video conversion** (for AVI, WMV, MPEG-2) is **off by default** because it's heavy. If you turn it on, it's limited to 720p and to the number of videos you allow at once (default 1).
- New files are read once (`ffprobe` for details and one thumbnail per video) at the lowest priority, one at a time. After that a scan only checks file dates.
- **Lite mode** (Settings › This device) turns off big backgrounds and animations for older TVs.
- Settings › *Server right now* shows processor use, memory and active streams.

## Without Docker

You need Node.js 20 or later. ffmpeg is optional.

```
MEDIA_DIR=/path/with/movies-tv-home DATA_DIR=./data node server/server.js
```

## Limits worth knowing

- Browsers play H.264 everywhere. HEVC/H.265 plays in Safari, Edge and most recent TVs and phones; on others it needs video conversion turned on.
- Picking a different audio track in an MKV file uses sound conversion.
- With converted streams, seeking restarts the stream at the new point. This is normal.
- Embedded picture-based subtitles (PGS from Blu-ray rips) can't be shown. Text subtitles (SRT, ASS, VTT) work.
