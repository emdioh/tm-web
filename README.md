# TM Web

A single-file, static web app that ports the core workout timer functionality of [timer-machine-android](https://github.com/emdioh/timer-machine-android) to the browser with **Chromecast** support, **JSON + YAML routine import**, **10-foot TV visuals**, and **Web Audio API beeps** — with zero Android or backend dependencies.

## Features

- **Single self-contained HTML build (`dist/index.html`)**: All JS, CSS, YAML parser, and Web Audio synthesizer are inlined. Open it directly from disk (`file://`) or host on GitHub Pages / Cloudflare Pages for HTTPS + Chromecast.
- **Exact Timer Machine logic parity**:
  - Nested `Step` / `Group` loops, `startStep` / `endStep`, `SKIP` (`first`, `last`, or specific loops), `HALT`, `HALF`, `COUNT`, and `BEEP`.
  - Workout label parsing (`StepLabelParser`: intensity `%`, ranges, cadence `RPM`, `Seated`/`Standing`, gear ramps, warm-up/cool-down) and difficulty scoring (`TimerSummaryCalculator`: total/active duration, hardness, Easy/Moderate/Hard/Very Hard bands, sorting by name/duration/difficulty).
- **Load routines from anywhere**:
  - **Filesystem**: File picker or drag-and-drop `.json` / `.yaml` / `.yml` anywhere on the page.
  - **Web URL**: Fetch any CORS-enabled JSON/YAML file (GitHub raw, Gist, Cloudflare Pages) or a manifest JSON (`{ "sources": ["./a.yaml", "./b.json"] }`). Supports `?source=<url>` query param for auto-loading on startup.
  - **Paste**: Paste Timer Machine Android JSON backups, single shared timer strings, or concise YAML.
  - **Export**: Download your library back as Timer Machine Android JSON or clean YAML.
- **Three ways to run on a TV / Classic Chromecast**:
  1. **DashCast ($0, zero registration — enabled by default)**: On HTTPS in Chrome (Android or Desktop), tapping **Cast** sends the routine URL (`#tv=...`) to DashCast (`84912283`) so the Chromecast displays and runs it immediately (fire-and-forget).
  2. **Custom Web Receiver ($5 one-time — full two-way remote)**: Register a Custom Web Receiver in the [Google Cast Developer Console](https://cast.google.com/publish/) pointing to `https://<your-site>/index.html?receiver=1`, then enter your App ID in **Settings**. Gives full Play/Pause/Prev/Next/+15s/Mute remote control from Android Chrome while your phone screen sleeps.
  3. **TV Mode + Tab/Screen Cast ($0, works offline)**: Open any routine in full-screen TV mode and cast via Desktop Chrome Tab Cast or Android Screen Cast.

## Concise YAML Format

```yaml
name: Sweet Spot 3x8
folder: Cycling
defaults:
  countdown: 5 # beep last 5s of each step
steps:
  - 5m Warm-up 55% @85RPM Seated
  - repeat: 3
    name: Main Set @90RPM
    steps:
      - 6m 88-92% Seated | half
      - 2m 100% @75RPM Standing
      - 3m Recovery 50% @85RPM Seated | skip=last
  - 5m Cool-down 50% Seated
```

Multiple routines can live in a single YAML file under `routines: [...]` or separated by `---`.

Supported inline step modifiers after `|`:
- `skip=last`, `skip=first`, or `skip=1,3` (1-based loop numbers)
- `half` (double-beep at halfway)
- `count=5` (countdown ticks for last N seconds)
- `beep` or `beep=2` (beep on step start)
- `halt` (pause and wait for manual continue at end of step)

## Development & Build

```bash
npm install
npm test        # Run unit tests (Vitest)
npm run dev     # Start dev server
npm run build   # Type-check + build self-contained dist/index.html
```

## Hosting on GitHub Pages / Cloudflare Pages

Deploy the built `dist/index.html` (a single file!) to any static HTTPS host:
- Normal app: `https://<your-host>/`
- Auto-load routines from URL: `https://<your-host>/?source=https://raw.githubusercontent.com/.../routines.yaml`
- Google Cast Custom Receiver URL: `https://<your-host>/?receiver=1`
