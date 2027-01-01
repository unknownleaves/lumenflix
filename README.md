# Lumenflix

> **Lumenflix is not open source. All rights reserved.** You need the owner's written permission before you use, share or sell it. To ask, [open an issue](https://github.com/unknownleaves/lumenflix/issues). See [LICENSE](LICENSE).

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
- Age ratings such as `PG-13` or `TV-14` come from `.nfo` files or the web lookup. TVmaze has no age ratings, so add a TMDB key if kids should see shows. **Titles without a rating are hidden from kids and teen profiles.** Home videos are always visible.
- Trailers: put `Movie-trailer.mp4` or a `trailers` folder inside the movie's folder.
- **Posters and details come from the web automatically.** Lumenflix looks up each movie and show by its file or folder name: movies on iTunes, shows on TVmaze, anime on MyAnimeList (Jikan), with **Cinemeta** (the IMDb-based catalogue behind Stremio) as a backup for anything those miss. If a service is down, Lumenflix tries again 30 minutes later. Settings › *Server right now* shows how many posters were found and the last problem, if any. You don't need an account. Add a free **TMDB** key in Settings for the best matches, background pictures and age ratings.
- **Wrong poster? Rename it.** Rename the file or folder to the real title and year, e.g. `Inception (2010)`. On the next scan, or after Settings › Scan now, Lumenflix looks it up again and the poster updates. Admins also get a **Refresh info** button on each title page.
- Only titles are sent to those services. You can turn web lookups off in Settings. Your own `poster.jpg` and `.nfo` files always win over what's found online.
- Free tools like **tinyMediaManager** can fetch posters, descriptions and ratings and save them as `.nfo` files in exactly this layout.

### Your own sections

Any library with its own name gets its own tab and its own row on the home page. Its titles stay out of the Movies and Shows tabs. Set it up with the `LIBRARIES` line in your compose file, in the form `Name=type:/path`. The type must be `movies`, `tv` or `home`:

```
- LIBRARIES=Movies=movies:/media/movies;TV Shows=tv:/media/tv;Anime=tv:/media/anime;Mystery=movies:/media/love
```

Here "Mystery" is the tab name, `movies` is the kind of content, and `/media/love` is the folder inside the container.

#### Private sections (`private` type)

`Mystery=private:/media/love` makes a section that keeps to itself:

- **Folders only.** Each folder becomes one title, and every video inside it, including in subfolders, is listed under it. Loose videos sitting directly in the library folder are ignored.
- **Only in its own tab.** It never appears on the home page, in Continue watching, Top 10, New & Hot, Clips, search or "More like this".
- **Pictures come from the videos themselves.** Thumbnails are cut from a frame when you browse, kept only in memory, and never written to the NAS or cached by the browser. Nothing is looked up online.
- **Its own home page.** The tab opens on a dashboard just for that section: a featured folder, then Continue watching, Newest videos, Recently added, My List and Watched recently, then the full list. Every named section, such as Anime, gets one too.
- **Browse folders like on a computer.** Opening a folder shows its subfolders, then the videos and pictures directly inside it. Open a subfolder to see what's in it, at any depth, with a path at the top (Mystery › Trip to Paris › Day 2) to go back.
- **Subfolder pictures.** A subfolder's card uses a picture from inside it: `cover`, `folder`, `poster`, `thumb` or `front` if there is one, otherwise the first picture by name. With no pictures it uses a frame from its first video. Pictures open full screen; use the arrow keys or swipe to page through them. JPG, PNG, WebP, GIF and BMP are supported.
- **No seasons or episode numbers.** Videos are listed by name in file-name order (`clip 2` comes before `clip 10`). **Play** on a folder plays its videos, then each subfolder's in turn.
- Hidden from kids profiles. For playback, Lumenflix still remembers each video's length and where you stopped.

## 2. Install on your UGREEN NAS

You need a UGREEN NAS that runs **UGOS Pro** (the DXP series). GitHub builds the Lumenflix image automatically, so the NAS only downloads it.

1. In **App Center**, install **Docker**.
2. Open **Docker**, click **Project** in the left sidebar, then **Create**.
3. Name the project `lumenflix`. For **Storage path**, create and choose a folder named `docker/lumenflix`. Profiles, settings and thumbnails are saved there.
4. Paste the contents of [`docker-compose.ugreen.yml`](docker-compose.ugreen.yml) into the Compose box.
5. Change the **left side** of the three media lines to your own folders. Files › right-click a folder › Properties shows its full path, usually starting with `/volume1/`. Remove any line you don't need, for example if you have no home videos.
6. Click **Deploy** (or **Confirm**). The NAS downloads the image, about 60 MB, and starts Lumenflix.
7. In a browser, go to **http://YOUR-NAS-IP:8787**, for example `http://192.168.1.20:8787`. Create the first profile; it becomes the **admin**.

**Updating:** in Docker › Project › lumenflix, stop the project, choose to pull or update the image, and start it again. Your profiles stay in `docker/lumenflix/data`.

**Build it yourself instead:** upload this whole repo to a NAS folder and use [`docker-compose.yml`](docker-compose.yml), which builds from the `Dockerfile`.

## 3. Watch on…

- **TV:** open the TV's web browser and go to the address above. Arrow keys on the remote move between items, and OK/Enter selects. You can also cast from your phone.
- **Phone or tablet:** open the address, then use *Add to Home Screen* so it opens like an app.
- **UGREEN remote links (`…ugdocker.link`):** UGREEN can give a container a web link that works from anywhere, already secure (https). Use the link for port **8787**, e.g. `app-8787-yourname.us14.ugdocker.link`. Because it's already https, VR headsets and phone motion work through it without the certificate warning. The port 8443 link works too. These links reach Lumenflix from the internet, so set `LUMENFLIX_PASSWORD` when you use them. Add the link as `LUMENFLIX_REMOTE=https://…` in the compose file and the Android app will always use it when you're away.
- **Android app:** download [Lumenflix.apk](https://github.com/unknownleaves/lumenflix/releases/latest/download/Lumenflix.apk) on your phone and install it (allow your browser to install apps when Android asks). Open it on your home Wi-Fi: it finds your NAS by itself and asks only for your Lumenflix password, once. After that it opens straight to Lumenflix, using the fast home address on Wi-Fi and your UGREEN link everywhere else, switching by itself. Away from home for the first sign-in? Open Lumenflix in the phone's browser, go to **Settings → Connect the app on this phone**, and tap the link. Admins can see and sign out connected phones in Settings.
- **Away from home:** don't expose port 8787 to the internet. The safe way is a VPN to your home network, such as UGREEN's own remote access, Tailscale or WireGuard. Whatever you use, set `LUMENFLIX_PASSWORD` (see *Security*).

---

### Android playback away from home

The Android app opens ordinary remote library videos in its built-in player and requests the original file in small byte ranges. Keep the server and APK up to date. Remote links must pass through HTTP range requests and the signed-in session. If the connection drops, Retry keeps the same playback mode. Unsupported formats may still require server conversion. Direct playback needs enough home upload speed for the original bitrate. Live TV and VR/3D use their own players.

With **Settings → Convert video when needed** enabled, the Android player offers **Auto** on higher-resolution library videos. It starts with the original and can switch to a lower-bitrate 720p or 480p stream when the buffer runs low. It checks for sustained recovery before moving back up. The server creates these streams on demand, so a switch can briefly pause playback. Select **Original only** to disable automatic quality changes on this device.

### Cast a library video to a TV

Open Lumenflix using the NAS local IPv4 address on home Wi-Fi. Select **Cast to TV** beside Search to choose a screen for the next video within two minutes, or use Cast in the player for the current video.

- **DLNA** sends the original file directly from the server to a compatible TV, including Samsung models with media rendering enabled. Approve access on the TV if asked. Format and seek support depend on the receiver. The video travels over local HTTP with a temporary link restricted to that TV and file.
- **Try mirroring** identifies a device that advertised an app launcher without a compatible video renderer. On supported Fire TV Sticks, enable Display Mirroring and select the stick in the phone’s mirroring menu. Compatibility depends on both devices. A DLNA receiver app on the stick is another option.
- **Receive on this screen** is the optional browser receiver. On the TV, open Cast and select this option or visit `/cast`. Use the same profile on both devices. Choose **Allow without a code** for one video within five minutes, or enter the TV code after picking the screen.

Discovery uses SSDP from the server. Keep the NAS and TV on the same LAN. Guest network isolation or Docker networking can block multicast. On Linux, if necessary use `network_mode: host` in place of the Compose ports section, after checking the NAS firewall and port availability. Keep ports private. Browser pairing works without multicast.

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

## Zoom, 3D and VR

Lumenflix uses the renderer from **[Lumen VR Player](https://github.com/unknownleaves/lumen-vr-player)** (in `public/vr/`). It only loads when a video needs it, so normal playback stays as light as before.

- **Zoom any video:** scroll, pinch, or press `+` / `−`. Drag to move around the zoomed picture. Press `0` or tap the `150% ✕` chip to go back.
- **VR videos** (360°, 180°/VR180, 180° fisheye, flat or 3D): drag to look around and scroll or pinch to zoom. On a phone, use **Look by moving the phone**. Press `R` to recenter.
- **3D movies** (side-by-side or top-bottom, full or half). Choose how to show them in the player's **glasses button** › *Show 3D as*:
  - **One picture (2D)** for an ordinary screen.
  - **Red/cyan 3D glasses** (anaglyph).
  - **3D TV**: sends the side-by-side picture straight to the TV. Then switch the TV's 3D mode to side-by-side.
- **VR headsets** (Meta Quest, Pico…): open the **secure address** `https://YOUR-NAS-IP:8443` in the headset's browser. The first time, accept the certificate warning (*Advanced → Proceed*). Open a video and press **VR headset** (or `V`). VR videos surround you, and 3D or ordinary movies play on a big virtual cinema screen. Trigger = play/pause, grip = recenter.
- **Detection:** the type is worked out from file-name tags (`_360`, `_180_LR`, `VR180`, `_TB`, `3D HSBS`, `fisheye`…) or from the video's own VR metadata. If it guesses wrong, pick the right type in the glasses menu and choose **Remember for this video**. Title pages show a badge such as `180° VR 3D`.
- **Sharper picture** (glasses menu) turns on GPU upscaling and sharpening. It runs on the viewing device, not the NAS.
- Browsers only allow headsets and phone motion on secure pages, which is why the second address exists. Lumenflix makes its own certificate the first time it starts and keeps it in the data folder.

## Staying light

- **Direct play first.** The browser receives the file as-is, so the NAS only reads from disk.
- **Sound conversion** is used only when a file has Dolby/DTS sound or another track the browser can't play. It copies the picture and converts just the audio, which is cheap. You can turn it off in Settings.
- **Video conversion** (for AVI, WMV, MPEG-2, or videos too big or new for a browser) is **off by default** because it's heavy. If you turn it on, it's limited to 720p (VR: 2560 wide) and to the number of videos you allow at once (default 1).
- **Intel NAS (DXP series):** uncomment the `devices: /dev/dri` lines in the compose file and Lumenflix converts on the Intel video chip (Quick Sync), at up to 3840 wide for VR, with little processor use. It checks this at startup and logs the result. **ARM models (DH4300 Plus)** convert on the processor.
- New files are read once (`ffprobe` for details and one thumbnail per video) at the lowest priority, one at a time. After that a scan only checks file dates.
- **Lite mode** (Settings › This device) turns off big backgrounds and animations for older TVs.
- Settings › *Server right now* shows processor use, memory and active streams.

## Security

Lumenflix is built to be safe to reach through a remote link, as long as you set a house password.

- **House password** (`LUMENFLIX_PASSWORD`): browsers get Lumenflix's own sign-in page (with a show-password eye) and stay signed in until you sign out in Settings or change the password. Required for any access from outside your home network. Without one, Lumenflix refuses outside connections. Choose a long password that only you know.
- **Guessing protection:** after 5 wrong passwords or PINs, that device is locked out for 1 minute, then 2, 4… up to an hour. If more than 100 wrong passwords arrive in 10 minutes, outside attempts are paused while home keeps working. Attempts are logged in the container's log.
- **PINs on admin profiles:** Settings › *Security* warns about any admin profile without one. Admins can change settings, so give them PINs.
- **Only its own names:** Lumenflix only answers to its IP address, local names, `*.ugdocker.link` and Tailscale names. This blocks "DNS rebinding" attacks from websites you visit. Add other names in `ALLOWED_HOSTS` (comma-separated).
- **Browser protections:** a strict content security policy, no embedding in other sites, no referrer leaks, and changes only accepted from Lumenflix's own pages.
- **Outbound limits:** posters are only downloaded over https from the known poster services. Live TV channel lists must be network (http/rtsp) addresses, never files or the server itself, and ffmpeg may only open the protocols each job needs.
- **Locked-down container:** read-only system, no privilege escalation, all Linux capabilities dropped except reading your media. Media folders are mounted read-only. The certificate key is readable only by its owner.
- **Updates:** the image is rebuilt every week with the latest Alpine, Node and ffmpeg security fixes. Every GitHub action in the build is pinned to an exact commit.

**If the container won't start after adding the hardening lines** (some older Docker versions), remove `read_only: true` first and tell whoever maintains your setup.

**The Android app** stores no password. Signing in gives the phone its own random key, kept encrypted by Android's hardware keystore; the server stores only a fingerprint of it, so a copy of the server's files can't be used to sign in. Each phone can be signed out from Settings. At home the app only accepts your NAS's own certificate (pinned when you sign in); away it uses normal https checks. It never loads other websites inside the app, asks for no camera, location or contacts access, and is excluded from phone backups. One-time connect links expire after 10 minutes and work once; the app always asks before using one.

## Smooth playback of every format (MP4, MKV, AVI, and more)

Lumenflix converts as little as possible:
- **Plays as it is** whatever the device can play.
- **Repackages** MKV and AVI files that hold H.264 or HEVC. That's a light job: the picture is copied, and the sound is copied too when the device plays it (AAC, or Dolby Digital / Dolby Digital Plus 5.1 on devices that support them).
- **Converts the picture** only for formats no browser plays, such as DivX/Xvid AVI, WMV and MPEG-2, or HEVC on devices without HEVC support. Turn this on in Settings › *Convert video when needed*.

**Use the NAS's video engine.** On the UGREEN DH4300 Plus (Rockchip RK3588), give the container the chip's video devices, and conversion runs on the chip instead of the processor. It's many times faster, up to full HD, and doesn't stall:

```yaml
    devices:
      - /dev/mpp_service:/dev/mpp_service
      - /dev/rga:/dev/rga
      - /dev/dma_heap:/dev/dma_heap
      - /dev/dri:/dev/dri
```

Settings then shows *Video engine: Rockchip video engine*. Without it, Lumenflix converts on the processor with its fastest settings (720p), so give the container several cores (`cpus: 6.0`).

**Phone-ready copies (best for 4K and HEVC 10-bit films).** Converting a 4K film *while you watch* is the heaviest job a NAS can do, and over the remote link a 4K original is often too much data anyway. Turn on Settings › Playback › *Prepare phone-ready copies*, or press **Prepare for phones** on a title's page (admins). The NAS then makes a 1080p H.264 copy in the background, at the lowest priority, one film at a time, pausing whenever anyone watches a live conversion. After that, phones, browsers that can't play the original, and the remote link play the copy like any ordinary video: smooth, seekable, about 5 Mbit/s. A copy takes about 4–5 GB per 2-hour film and lives in the data folder. It's removed when its original changes, and automatic copies stop at the space limit (500 GB unless set).

**Clearer sound.** When surround sound has to become stereo, the dialogue channel is kept at full level, so voices aren't buried under music and effects.

## Finding the real title, cast and IMDb rating

When a movie's file name is wrong (`disk1_track03.mp4`, `movie_final.mkv`), Lumenflix works out what the video actually is. It identifies the video itself and never recognises faces.

1. **File fingerprint.** Add a free OpenSubtitles API key in Settings › *Finding the real title*. Each file's fingerprint (its size plus a hash of its first and last 64 KB) is checked against OpenSubtitles' list of known releases. An exact match gives the title, year and IMDb id. Only the fingerprint is sent.
2. **The title written inside the file**, when there is one, checked against the movie catalogues.
3. **The title on screen.** A few frames from the opening minutes (and the end credits) are read with tesseract. A title read this way is used only if a catalogue lists it with the same running time (within 12%).

After that, the usual lookup fetches the poster, cast, plot and **IMDb rating**, and the title page links to IMDb. Anything that can't be identified keeps its current name. An admin can also type the right title on its page (**Set the title**). Your own `.nfo` titles always win.

**Thumbnails** for episodes and videos come from the most typical of about 50 frames (not a black or half-faded one), at 640 px wide.

**Cast with photos.** Movies and shows show their cast with photos from TMDB or TVmaze.

**Private sections** (like Mystery) are for admin profiles only. Other profiles don't see the tab, the section, its search results or its pictures, and opening one of its addresses directly just says "not found". Give your admin profile a PIN so nobody else can switch to it.

**Private sections.** Each video has its own page, like a movie. If your folders are named after who's in them, those names become the cast (Settings › *Folder names are who's in the videos*). Names like "Favorites" or "2024" are skipped.

Turn on *Look up published adult scenes and profile photos* and add a ThePornDB API token to go further (off by default). Lumenflix then looks for each video in ThePornDB's list of published scenes, in this order:
- the file fingerprint;
- a JAV code (like `ABP-123`) in the file name or on screen;
- a scene title read on screen;
- a studio watermark on screen, together with the folder's name and the exact running time.

A match gives the real title, studio, date, the names the studio credits and the studio's cover. Each folder name gets the published profile photo of exactly that name. Faces are never used to identify anyone. Only fingerprints, codes, on-screen text and folder names are sent, never pictures. Photos and covers are kept in memory only. Unpublished and home videos keep their names. Admins can fix a name or cast by hand (**Edit name & cast**).

**Model profiles.** A Mystery folder named after a person gets a profile card: photo, name, a short note, and buttons for her pages (Instagram, X, OnlyFans, Fansly, TikTok or any https page). You add the pages yourself with **Edit profile**. Pages she published on her ThePornDB profile are offered as suggestions, but Lumenflix never searches social media by itself. In the Android app, a page opens inside Lumenflix in a built-in viewer, where you can sign in to your own Instagram or X. In a web browser it opens in a new tab, because Instagram and X don't allow being shown inside other sites. Pictures you keep in her folder show as her photo gallery.

## Foreign-language subtitles

English movies with a scene in another language get English subtitles for just those lines, automatically:

- **Forced subtitles** that come with a movie (inside the file, or next to it as `Movie.en.forced.srt`) are switched on by themselves when you play it. Each profile can turn this off in Settings.
- **Made on your NAS** for movies that don't have them: turn on **Settings → Foreign-language subtitles**. Lumenflix downloads a speech model once (whisper.cpp; 75–466 MB, checked against its published fingerprint), then listens to each English soundtrack at the lowest priority, finds stretches that are clearly another language, and translates only those. Nothing is sent anywhere. It pauses while the NAS is converting video for someone. Expect roughly the length of the movie (or more) per film on a NAS processor; each movie is done once.

## Without Docker

You need Node.js 20 or later. ffmpeg is optional.

```
MEDIA_DIR=/path/with/movies-tv-home DATA_DIR=./data node server/server.js
```

## Safari, iPhone and iPad

Apple's browsers are stricter than Chrome: they can't play MKV files, and they won't accept a video that's converted as one continuous stream. When a video needs converting there, Lumenflix switches to **HLS**, Apple's own streaming format. It sends the video in small 4-second pieces, kept a little ahead of playback in the data folder and deleted when you stop. HEVC video is passed through untouched (tagged `hvc1`, which Apple requires), so iPhones and Macs usually only need the sound converted. On iPhone, the full-screen button opens the iPhone's own player.

## Limits worth knowing

- Browsers play H.264 everywhere. HEVC/H.265 plays in Safari, Edge and most recent TVs and phones; on others it needs video conversion turned on.
- Picking a different audio track in an MKV file uses sound conversion.
- With converted streams, seeking restarts the stream at the new point. This is normal.
- Embedded picture-based subtitles (PGS from Blu-ray rips) can't be shown. Text subtitles (SRT, ASS, VTT) work.

## Licence

Copyright © 2026 unknownleaves. All rights reserved. Lumenflix is proprietary software. Using, copying, changing, sharing or selling it needs the owner's written permission, and unauthorised use may lead to legal action: see [LICENSE](LICENSE). Third-party components keep their own licences.
