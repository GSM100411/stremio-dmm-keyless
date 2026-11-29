# Stremio DMM Keyless Addon

A Stremio addon that fetches Debrid Media Manager (DMM) results using free addons (Torrentio, Peerflix) **without requiring a paid DMM sponsor API key**.

## How it works

This addon replicates the "keyless" approach from the TorrentRSS Android app:
1. Uses free Stremio addons (Torrentio, Peerflix) as DMM proxies
2. Fetches streams directly from their `/stream` endpoints in parallel
3. Parses and merges results, enriching each stream with DMM-style metadata
4. Optionally verifies instant availability against your own debrid API keys
5. No DMM API key required - works completely free

## Features

- ✅ **No paid API key needed** - uses free Torrentio/Peerflix addons
- ✅ **Movies & Series support** - both types work
- ✅ **Rich metadata display** - resolution, source, codec, HDR/DV, audio format, audio languages, subtitles, size, duration, pack/multi-file
- ✅ **Multi-debrid cache badges** - `RD+`, `AD+`, `TB+`, `PM+`, `DL+`, `OC+` per stream when API keys are configured
- ✅ **Generic cache indicator** - shows `✓` from the free addons when no key is set
- ✅ **Merged results** - combines Torrentio + Peerflix, deduplicates by infoHash
- ✅ **Configurable sorting & limits** - cache/seeders/size; leave Max streams empty for unlimited
- ✅ **Correct `hideUncached`** - unchecked keeps cached **and** uncached (P2P) streams
- ✅ **Season/Episode support** - for series (e.g., `tt0944947:1:1`)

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

### `hideUncached`

- **Unchecked (default):** returns cached **and** uncached/P2P streams.
- **Checked:** keeps only streams confirmed cached. Without any API key it uses the free addon signal; if every configured service fails it falls back to that signal instead of returning an empty list.

### `Max streams`

Leave the field empty (or `0` / `null`) to return every filtered result. A positive value applies that limit.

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
| `GET /meta/{type}/{id}.json` | Basic metadata (returns null - Stremio uses TMDB) |

## Usage Examples

**Movie:** `http://localhost:7000/stream/movie/tt0111161.json` (The Shawshank Redemption)

**Series Episode:** `http://localhost:7000/stream/series/tt0944947:1:1.json` (Game of Thrones S01E01)

## Stream Format

Each stream includes:
- `name`: compact line, e.g. `2160p | REMUX | DV | HDR10 | 6.4 GB | S:184 | RD+`
- `title`: release title, then rich details (`Audio: EN/FR | Subs: EN/FR | DTS-HD MA 5.1 | 2h 22m`), then filename
- `infoHash` + `fileIdx`: torrent hash and file index (Torrentio-style)
- `behaviorHints`: `bingeGroup`, `filename`, `notWebReady=true`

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

## Limitations

- No DMM Torznab API features (requires sponsor key)
- Relies on Torrentio/Peerflix uptime
- Debrid cache checks depend on each provider's public API; Real-Debrid/AllDebrid may restrict instant availability and the addon then falls back to the free addon signal
- Highway has no automatic cache-check endpoint (key can be stored but no `HW+` badge)
- Metadata fetched from TMDB by Stremio, not DMM

## Credits

Based on the keyless DMM implementation from [TorrentRSS](https://github.com/andcode/TorrentRSS) Android app.
Uses free addons: [Torrentio](https://torrentio.strem.fun) and [Peerflix](https://addon.peerflix.mov).
