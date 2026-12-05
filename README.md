# Kopi Hideout review build

This fork branch combines the fixes proposed in [#4](https://github.com/amnotpopichu/kopi/pull/4), [#5](https://github.com/amnotpopichu/kopi/pull/5), and [#6](https://github.com/amnotpopichu/kopi/pull/6). The review package is for Windows x64, with a separate app identity and fork-only updates. No macOS build is represented as verified. The instructions below describe the original project, not the Hideout test installer.

# kopi

hiya this is kopi, a free open source lyrics display inspired by [verci](https://www.verci.xyz). yes this is built with ai, but hopefully it isnt low quality slop, and is rather a usable high quality app. if ur interested in technical or more details, find it at [kopi-lyrics.vercel.app](https://kopi-lyrics.vercel.app).

**Download:** [Mac](https://github.com/amnotpopichu/kopi/releases/latest) · [Windows (not as good as mac)](https://github.com/amnotpopichu/kopi/releases/tag/windows-v1.0.3)

| | |
|---|---|
| ![Messages](site/media/messages.jpg) Messages | ![Lotus river](site/media/river.jpg) Lotus river |
| ![Cut sheet](site/media/cut.jpg) Cut sheet | ![Fly-through](site/media/fly.jpg) Fly-through |
| ![Constellation](site/media/constellation.jpg) Constellation | ![Cover art](site/media/cover.jpg) Cover art |


## What it does

kopi is an app that displays your lyrics on your screen in an aesthetic manner. rather than having to sit through spotifys boring lyrics tab, (and have to have it take space on your desktop), you can run kopi on your desktop, or lockscreen, allowing you to view the lyrics as they happen in real time. This project was heavily inspired by verci, except they had a pay wall (and after scrolling reels i decided i wanted it) so used claude code to build it myself (and some open source models to bug hunt so i don't burn my usage). 

the site is genuienly just to host downloads and shouldn't really be considered for much

# how does it work
ima be real i used claude for this and im a hardware guy but ill explain it to the best of my abilities. the main thing that it uses is it pulls what you are listening from spotify and apple music reading its data (hence the permission) and then pulls lyrics online (using AMLL community database, NetEase, LRCLIB, in this order as fallbacks). If none exist, it tries NetEase line text. from there its just an application (built on swift and tauri [p much js rust]). from there you have menu bar access (or the windows equivelent) for quick changes, or the full app to fully swap themes. mac also has a lock screen version.

## How to run it

### Mac (macOS 14.2 or later, Apple silicon)

1. Download the `.dmg` from [the latest release](https://github.com/amnotpopichu/kopi/releases/latest), open it and drag kopi into Applications.
2. Open kopi, and press **Open Anyway** on any mac popups.
3. go through tutorial :D


Or install from Terminal

```bash
curl -fsSLo install.sh https://raw.githubusercontent.com/amnotpopichu/kopi/6d142d9a88112dc3f46a53450205a40e932dbb74/site/install.sh && [ "$(shasum -a 256 install.sh | cut -d' ' -f1)" = "4edbb6c96366994372d54c478461027cdd17f3e92ededcaa6a8f461911e1eaf9" ] && zsh install.sh
```

The command is pinned to commit `6d142d9`, and the script runs only if its SHA-256 is `4edbb6c96366994372d54c478461027cdd17f3e92ededcaa6a8f461911e1eaf9`. Update both when the installer changes.

### Windows 10 or 11 (early test)

1. Download the installer from [the Windows release](https://github.com/amnotpopichu/kopi/releases/tag/windows-v1.0.3) and run it. If Windows warns you, choose **More info**, then **Run anyway**,

Licensed under the [Mozilla Public License 2.0](LICENSE).

# Disclaimers
1. made with ai
2. hackatime was not properly configured when i first started so i lost a few hours there
