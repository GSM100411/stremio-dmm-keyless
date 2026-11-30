# Stremio DMM Keyless Addon

A Stremio addon that fetches Debrid Media Manager (DMM) results using free addons (Torrentio, Peerflix, TorrentsDB) **without requiring a paid DMM sponsor API key**.

## How it works

This addon replicates the "keyless" approach from the TorrentRSS Android app:
1. Uses free Stremio addons (Torrentio, Peerflix, TorrentsDB) as DMM proxies
2. Fetches streams directly from their `/stream` endpoints in parallel. Torrentio and Peerflix are queried twice: once with the Real-Debrid provider prefix (cache signal) and once on the plain endpoint (full catalog), because the provider-prefixed view hides non-cached torrents.
3. Parses and merges results, enriching each stream with DMM-style metadata
4. Optionally verifies instant availability against your own debrid API keys
5. No DMM API key required - works completely free

## Features

- ✅ **No paid API key needed** - uses free Torrentio/Peerflix/TorrentsDB addons
- ✅ **Movies & Series support** - both types work
- ✅ **Real Debrid playback resolution** - cached streams play through a server-side `/play` redirect that resolves a direct provider URL (Real-Debrid, AllDebrid, TorBox, Premiumize, Debrid-Link, Offcloud); uncached streams fall back to `infoHash` + `fileIdx` (P2P)
- ✅ **Readable emoji lines** - `name` shows badge, resolution and source; `title` shows codec/HDR/size/seeders, audio/subs, then pack/filename/provider
- ✅ **Rich metadata display** - resolution, source, codec, HDR/DV, audio format, audio languages, subtitles, size, duration, pack/multi-file
- ✅ **Broad subtitle detection** - recognises `sub`/`subs`, `subbed`, `softsub`, `hardsub`, `ESub`, `VOSTFR`, `MULTI`, language-suffixed tags (`SUBPL`, `FRsub`) and bracketed language lists (`[Rus Eng]`); avoids false positives (`resub`, `presub`), uppercase-only `CC`
- ✅ **Multi-debrid cache badges** - `⚡ RD+`, `☁️ AD+`, `📦 TB+`, `💠 PM+`, `🔗 DL+`, `🌥️ OC+` per stream when API keys are configured
- ✅ **Generic cache indicator** - shows `✅` from the free addons when no key is set
- ✅ **Merged results** - combines Torrentio + Peerflix + TorrentsDB, merges cache signals and deduplicates by infoHash/file variant
- ✅ **Configurable sorting & limits** - 9 sort modes including 3-criteria combinations (`Cache → Resolution → Size`, `Cache → Resolution → Seeders`, `Resolution → Cache → Size`); unlimited by default, set Max streams to cap the list
- ✅ **Correct `hideUncached`** - unchecked keeps cached **and** uncached (P2P) streams
- ✅ **Season/Episode support** - for series (e.g., `tt0944947:1:1`)
- ✅ **Advanced filters** - quick toggles for 4K/2160p only, 1080p only, REMUX only, DV/HDR10 only, CAM/TS exclusion; dedicated audio & subtitle language include/exclude (CSV, supports `MULTI`)
- ✅ **Presets** - one-click apply: *4K / HDR*, *Débrid Cache Only*, *Équilibré*
- ✅ **Import/Export** - copy config as JSON or Base64URL, paste to restore
- ✅ **Diagnostic logging** - detailed per-source raw counts, parse skips, merge/dedup stats, cache hits, per-filter rejection reasons, final kept/returned

## Installation

```bash
cd stremio-dmm-addon
npm install
npm start
```

Addon runs at `http://localhost:7000` with manifest at `http://localhost:7000/manifest.json`

### Add to Stremio

1. Open Stremio
2. Go to **Addons** → **Community Addons** → **Add Custom Addon**
3. Enter the manifest URL (or your deployed URL)
4. Install

## Configuration

Open `/configure` to build a manifest URL with your preferences. The configuration is Base64URL-encoded in the URL path.

### Display options

Toggle each metadata block independently: resolution, source quality, codec, HDR/Dolby Vision, size, seeders, filename, audio languages, subtitles, audio format, duration, pack/multi-file, cache badges and uncached (P2P) indicator.

### Debrid services & API keys

Enter an API key and enable any of: Real-Debrid (`RD+`), AllDebrid (`AD+`), TorBox (`TB+`), Premiumize (`PM+`), Debrid-Link (`DL+`), Offcloud (`OC+`), Highway (`HW+`).

When keys are present the addon checks instant availability per infoHash (short-lived in-memory cache to avoid rate limits) and shows exactly which configured services have the stream cached. If a check is restricted, slow or fails (e.g. Real-Debrid's restricted instant-availability endpoint), it falls back safely to the free addon cache signal.

> ⚠️ API keys are stored inside the manifest URL. Keep the URL private and do not share it.

### Playback resolution

When a stream is confirmed cached by one of your configured services, the addon emits a playback URL like:

```
https://your-addon/play/<token>/<infoHash>/<fileIdx>
```

The `token` is a Base64URL payload containing only the service id and that service's API key. When Stremio opens the URL, the server resolves the torrent (add → select file → poll until ready → unlock) and answers with a `302` redirect to the provider's direct download URL. Resolved URLs are cached in memory for 45 minutes.

If no key is configured, or the stream is not confirmed cached, the addon keeps using the classic `infoHash` + `fileIdx` fields so Stremio can play it as P2P. If resolution fails at play time the route fails fast with a readable message instead of silently falling back to a third party: `451` for legally blocked content, `429` for provider rate limits, `502` for other resolution errors. A 429 is retried at most once (500 ms); 451 is never retried.

> The playback token contains your API key. Treat generated stream URLs as private, and note that anyone holding one can use the key until the token is rotated (change the key / manifest URL).

### Sort modes

- **Cache → Resolution → Size** (`cache-resolution-size`) - cached first, then resolution, then largest file.
- **Cache → Resolution → Seeders** (`cache-resolution-seeders`) - cached first, then resolution, then most seeders.
- **Resolution → Cache → Size** (`resolution-cache-size`) - highest resolution first, then cached, then size.
- **Cache first, then Resolution** (`cache-resolution`) - cached streams first, then 4K → 1080p → 720p, then seeders.
- **Cache first, then Seeders** (`cache-seeders`, default) - cached first, then most seeders.
- **Cache first, then Size** (`cache-size`) - cached first, then largest file.
- **Resolution first, then Cache & Seeders** (`resolution-cache`) - highest resolution first, then cached, then seeders.
- **Seeders** (`seeders`) - most seeders first.
- **File Size** (`size`) - largest file first.

### `hideUncached`

- **Unchecked (default):** returns cached **and** uncached/P2P streams.
- **Checked:** keeps only streams confirmed cached. Without any API key it uses the free addon signal; if every configured service fails it falls back to that signal instead of returning an empty list.

### `Max streams`

Leave the field empty (or `0` / `null`) to return every filtered result. A positive value applies that limit.

### Filters

- **Quick Quality toggles** - 4K/2160p only, 1080p only, REMUX only, DV/HDR10 only, CAM/TS/TC/SCREENER exclusion.
- **Audio Languages** - Include/exclude CSV (e.g. `FR,EN,MULTI`). `MULTI` matches any multi-language stream. Exclude list removes streams carrying those languages (streams with `MULTI` are not auto-excluded).
- **Subtitle Languages** - Include/exclude CSV (e.g. `FR,EN,MULTI`). Requires subtitles to be present; unknown subtitle tracks are dropped when include is set.
- **Resolution range** - Min/Max resolution dropdowns.
- **Exclude Keywords** - CSV, word-boundary match (e.g. `3D`, `CAM`).
- **Exclude Languages (legacy)** - text-based filter kept for backward compatibility.

### Presets

One-click buttons in the configure page:

- **🎬 4K / HDR** — `only4k`, `hdrOnly`, `cache-resolution-size` sort.
- **⚡ Débrid Cache Only** — `hideUncached`, `cache-resolution-size` sort.
- **⚖️ Équilibré** — resets to balanced defaults (`cache-seeders` sort, CAM/TS excluded).

### Import / Export Config

- **Copy JSON** — copies the full config as pretty JSON.
- **Copy Base64** — copies the Base64URL-encoded config (same format used in manifest URLs).
- **Import** — paste JSON or Base64URL to populate the form instantly.

### Diagnostic Logging

Each `/stream` request logs a detailed summary:

```
[stream] diag custom movie/tt0111161 sort=cache-resolution-size limit=unlimited
  raw[Torrentio[rd]=238(title:2,hash:0),Torrentio[all]=500,Peerflix[rd]=125,Peerflix[all]=174,TorrentsDB[all]=96]
  total=1133 merged=601 duplicates=532 cached=103/601 cache[realdebrid:42,alldebrid:12]
  subs=88 filter{hideUncached:0,excludeCam:3,only4k:12} kept=597 truncated=0 returned=597 in 1842ms
```

Fields:
- `raw` — per-source stream counts and parse skip reasons (`title`, `hash`, `season`, `parse`).
- `total` — total raw items across sources.
- `merged` — after hash-based deduplication.
- `duplicates` — items merged away.
- `cached` — items with confirmed cache / free addon signal.
- `cache` — per-service cache hit counts.
- `subs` — items with detected subtitles.
- `filter` — rejection counts per rule (`hideUncached`, `excludeCam`, `excludeKeyword`, `excludeLanguage`, `audioLanguageInclude`, `audioLanguageExclude`, `subtitleLanguageInclude`, `subtitleLanguageExclude`, `minResolution`, `maxResolution`, `only4k`, `only1080p`, `remuxOnly`, `hdrOnly`).
- `kept` — items passing all filters.
- `returned` — final streams after limit.

This helps verify completeness vs. DMM and debug missing torrents.

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /manifest.json` | Addon manifest |
| `GET /configure` | Configuration page |
| `GET /:config/manifest.json` | Configured manifest |
| `GET /:config/configure` | Configured configuration page |
| `GET /stream/movie/{imdbId}.json` | Movie streams (e.g., `tt0111161`) |
| `GET /stream/series/{imdbId}:{season}:{episode}.json` | Series episode streams |
| `GET /:config/stream/{type}/{id}.json` | Configured streams |
| `GET /play/{token}/{infoHash}/{fileIdx}` | Resolve a cached stream and `302` redirect to the debrid direct URL (`fileIdx` may be `null`) |
| `GET /meta/{type}/{id}.json` | Basic metadata (returns null - Stremio uses TMDB) |

## Usage Examples

**Movie:** `http://localhost:7000/stream/movie/tt0111161.json` (The Shawshank Redemption)

**Series Episode:** `http://localhost:7000/stream/series/tt0944947:1:1.json` (Game of Thrones S01E01)

## Stream Format

Each stream includes:
- `name`: badge, resolution and source, e.g. `⚡ RD+ | 🎬 2160p | 💿 REMUX`
- `title`: up to three structured lines, e.g.
  ```
  🎞️ x265/HEVC • ✨ DV | HDR10 • 💾 54.3 GB • 🌱 184
  🔊 Audio: EN/FR • 💬 Subs: EN/FR • 🎧 DTS-HD MA 5.1 • ⏱️ 2h 22m
  📁 S01-S08 • 📄 release.mkv • ▶️ Real-Debrid
  ```
- `url` **or** `infoHash` + `fileIdx`: a `/play/...` resolution URL for confirmed cached streams, otherwise the torrent hash and file index (Torrentio-style) for P2P playback
- `behaviorHints`: `bingeGroup`, `filename`, `notWebReady=true`

## Testing

```bash
npm test
```

Unit tests cover:
- subtitle detection (markers, language codes, MULTI, VOSTFR, ESub, bracketed lists, false-positive avoidance)
- size parsing/formatting (decimal `GB` vs binary `GiB`, `,`/`.` separators, thousands)
- sorting modes (including 3-criteria combinations and numeric byte comparison)
- filters (quality, language include/exclude, CAM/TS, resolution range, MULTI handling)

## Deployment

### Docker

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
EXPOSE 7000
CMD ["node", "index.js"]
```

```bash
docker build -t stremio-dmm-keyless .
docker run -p 7000:7000 stremio-dmm-keyless
```

### Environment Variables

- `PORT` - Server port (default: 7000)
- `RESOLVE_TIMEOUT_MS` - Max time spent resolving a `/play` URL (default: 20000)

## Limitations

- No DMM Torznab API features (requires sponsor key)
- Relies on Torrentio/Peerflix/TorrentsDB uptime
- Debrid cache checks depend on each provider's public API; Real-Debrid/AllDebrid may restrict instant availability and the addon then falls back to the free addon signal
- Playback resolution depends on the provider's API and on the stream actually being cached; 451/401/403 fail immediately, 429 is retried once, and an uncached torrent returns `502` after the resolution timeout
- Highway has no automatic cache-check endpoint and no playback resolver (key can be stored but there is no `HW+` badge or `/play` URL)
- Metadata fetched from TMDB by Stremio, not DMM

## Credits

Based on the keyless DMM implementation from [TorrentRSS](https://github.com/andcode/TorrentRSS) Android app.
Uses free addons: [Torrentio](https://torrentio.strem.fun), [Peerflix](https://addon.peerflix.mov) and [TorrentsDB](https://torrentsdb.com).
