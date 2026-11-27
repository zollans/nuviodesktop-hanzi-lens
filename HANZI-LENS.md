# Hanzi Lens fork of Nuvio Desktop (macOS)

An unofficial fork of [Nuvio Desktop](https://github.com/NuvioMedia/NuvioDesktop) that adds Chinese-learning
subtitles to the macOS player. It is not affiliated with or endorsed by the Nuvio project; the Nuvio name and
logo belong to their owners. Licensed GPL-3.0 like the original (see `LICENSE`).

It is the Mac counterpart of the Hanzi Lens forks of [NuvioTV](https://github.com/zollans/nuviotv-hanzi-lens)
and IINA, and reuses the [Hanzi Lens IINA plugin](https://github.com/zollans/hanzi-lens-iina)'s overlay and
dictionary unchanged.

## What it adds

- **Pinyin over every character** of Chinese text subtitles (a track in the file, or an add-on subtitle), with
  tone marks and the 一/不 tone changes, drawn in the player's subtitle size, colour, outline and position.
- **English line underneath**, from the file's English subtitle track: it is loaded as mpv's (hidden)
  secondary subtitle and drawn by Hanzi Lens under the Chinese line.
- **Word lookup.** Click a word: playback pauses and a card shows its reading, HSK level, senses and the
  characters inside it (with a button to hear it). ← → step through words, ↓ opens the characters, ↑ goes back,
  Esc or Return (or a click elsewhere) closes the card and resumes.
- **Switches in the subtitle menu.** Subtitles ▸ (pick a track) ▸ Style shows a *Hanzi Lens* card at the top
  with Hanzi Lens / Pinyin / English line / Word lookup. The switches are remembered.
- The line rises above Nuvio's controls while they are shown.

Hanzi Lens takes over only when the selected subtitle is Chinese (by its language or title, or as soon as it
shows a Chinese line, which covers add-on subtitles that carry no language). Other subtitles are drawn by mpv as
before. Everything runs on the Mac; the dictionary is bundled.

## Changes from upstream

Made in November 2026 on top of upstream `Dev` at `1ece6d7a` (after 0.1.39-alpha).

- New: `composeApp/src/desktopMain/resources/player-ui/hanzi/` — the IINA plugin's overlay (`overlay.js`,
  `overlay.css`), dictionary code (`lib/`) and data (`data/words.js`, `data/chars.js`) copied unchanged from
  hanzi-lens-iina `ff676df`, plus `overlay.html`, `nuvio-shim.js` (stands in for IINA's plugin messaging) and
  `nuvio-overlay.css` (hides the sidebar and star buttons, which have no counterpart here).
- New: `player-ui/hanzi-host.js` — runs in the player's controls page: decides when to take over, picks the
  English track, puts the overlay in an iframe over the video, hit-tests clicks against the overlay's hit map
  and forwards them (the iframe itself takes no pointer events), handles the card's keys, the menu switches and
  the control-bar clearance. It only wakes up when the macOS bridge calls `window.nuvioHanziNative`, so Windows
  and Linux are unaffected.
- Modified: `native/macos/player_bridge.mm` — observes mpv `sub-text`, `secondary-sub-text`, `sid`,
  `secondary-sid` and `track-list` and forwards them (with the `sub-*` style) to the page; handles the page's
  `hanziLens` messages (take over: hide mpv's primary and secondary rendering; set the secondary track;
  pause/resume for the card; save the switches in `NSUserDefaults`); `setSubtitleVisible` keeps mpv's own line
  hidden while Hanzi Lens draws and tells the page; only the primary subtitle is reported as selected to Kotlin.
- Modified: `player-ui/controls.html` / `controls.css` (the switches card, the iframe layer, script tag),
  `NativePlayerBridge.kt` (installs the page files with the controls page, macOS only).
- Identity: app name *Nuvio Hanzi Lens*, bundle id `com.nuvio.media.desktop.hanzilens`, data in
  `~/Library/Application Support/Nuvio Hanzi Lens` and cache in `~/Library/Caches/Nuvio Hanzi Lens`, so it
  installs next to the official app. It registers no `nuvio://`/`stremio://` URL schemes (those stay with the
  official app). Its in-app updater reads this repo's releases instead of upstream's, so an upstream release
  can't replace it.
- Releases: `hanzi-release.properties`, `scripts/hanzi-release.sh`, `scripts/hanzi-upstream.sh`, a version
  suffix in `composeApp/build.gradle.kts` and the release source in `AppUpdaterPlatform.desktop.kt` (below).

## Build

Needs JDK 17+ (with `jpackage`), Xcode command-line tools and the macOS mpv runtime, which upstream keeps in
Git LFS (`git lfs pull --include="composeApp/src/desktopMain/native/macos/runtime/arm64/*"`).

The account backend and other public client values come from a gitignored `local.properties`
(`NUVIO_SUPABASE_URL`, `NUVIO_SUPABASE_ANON_KEY`, `NUVIO_SUPABASE_FALLBACK_URL`, `TMDB_API_KEY`, …; see
`composeApp/build.gradle.kts`, `generateRuntimeConfigs`). Without them the app builds but has no account sync.

    export JAVA_HOME=$(/usr/libexec/java_home)          # or your JDK's home; the media player's native build needs it
    ./gradlew :composeApp:createReleaseDistributable \
      -Pcompose.desktop.packaging.checkJdkVendor=false -Pnuvio.macos.arch=arm64
    ditto "composeApp/build/compose/binaries/main-release/app/Nuvio Hanzi Lens.app" "/Applications/Nuvio Hanzi Lens.app"

`./scripts/build-macos-release-dmgs.sh --package-only --skip-intel` builds a DMG instead. Builds are ad hoc
signed.

## Releases and updates

The in-app updater (Settings → Updates) reads this repo's GitHub releases (zollans/nuviodesktop-hanzi-lens).
Fork versions are `<upstream version>.hanzi.N` (`-hanzi.N` on a stable upstream version), so each one ranks
above the upstream build it is based on; N is `HANZI_REVISION` in `hanzi-release.properties`. The update is a
DMG: quit the app and drag the new copy over the old one.

    scripts/hanzi-upstream.sh            # new upstream commits on origin/Dev, and do they merge cleanly?
    scripts/hanzi-upstream.sh --merge    # merge them locally, only when clean (exit 3 = conflicts)
    scripts/hanzi-release.sh             # build the arm64 DMG, bump N, push, publish it as a GitHub release

`hanzi-release.sh` pushes the branch only after a successful build, and does nothing when nothing has changed since the last release.

To try the player without browsing to a title, start the app with
`NUVIO_DESKTOP_SMOKE_PLAYER_URL=file:///path/to/video.mkv` (upstream's player smoke mode).

## Known limits

- Text subtitles only (SRT/VTT/ASS read through mpv's `sub-text`); image subtitles are left to mpv, and styled
  ASS signs are drawn as plain lines at the bottom.
- No machine translation: without an English track there is no English line (the IINA plugin's Apple
  Translation helper is not wired in).
- No dictionary sidebar, transcript or starred words (the IINA fork's sidebar).
- A Chinese add-on subtitle is recognised from its first Chinese line, which mpv draws before Hanzi Lens takes
  over.
- The Nuvio sign-in is shared with the official app: supabase-kt keeps the session in Java's per-user
  preferences, not in the data folder. Avoid running both apps at the same time, or a token refresh in one
  can sign the other out.
- macOS only. The page code ships with the Windows and Linux builds but stays idle there.

## Data

`player-ui/hanzi/data/*.js` is generated from CC-CEDICT (CC BY-SA 4.0), CC-Canto (CC BY-SA 3.0), the Unicode
Unihan database (Unicode License v3), Make Me a Hanzi (LGPL-3.0-or-later), jieba word frequencies (MIT) and
complete-hsk-vocabulary (MIT); `lib/to-jyutping.js` is CanCLID's to-jyutping (BSD-2-Clause). The data stays under
CC BY-SA 4.0. See `player-ui/hanzi/THIRD_PARTY.md` and `player-ui/hanzi/licenses/`. The plugin's own code is MIT
(`player-ui/hanzi/LICENSE-hanzi-lens.txt`).
