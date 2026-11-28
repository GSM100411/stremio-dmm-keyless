# Stremio DMM Keyless Addon

A Stremio addon that fetches Debrid Media Manager (DMM) results using free addons (Torrentio, Peerflix) **without requiring a paid DMM sponsor API key**.

## How it works

This addon replicates the "keyless" approach from the TorrentRSS Android app:
1. Uses free Stremio addons (Torrentio, Peerflix) as DMM proxies
2. Fetches streams directly from their `/stream` endpoints
3. Parses and merges results, showing seeders, sizes, and Real-Debrid cache status
4. No DMM API key required - works completely free

## Features

- ✅ **No paid API key needed** - uses free Torrentio/Peerflix addons
- ✅ **Movies & Series support** - both types work
- ✅ **Real-Debrid cache indicators** - shows ✓ for cached content
- ✅ **Merged results** - combines Torrentio + Peerflix, deduplicates by infoHash
- ✅ **Sorted by quality** - highest seeders & largest files first
- ✅ **Magnet links** - direct magnet URLs for instant streaming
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
3. Enter: `http://localhost:7000/manifest.json` (or your deployed URL)
4. Install

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /manifest.json` | Addon manifest |
| `GET /stream/movie/{imdbId}.json` | Movie streams (e.g., `tt0111161`) |
| `GET /stream/series/{imdbId}:{season}:{episode}.json` | Series episode streams |
| `GET /meta/{type}/{id}.json` | Basic metadata (returns null - Stremio uses TMDB) |

## Usage Examples

**Movie:** `http://localhost:7000/stream/movie/tt0111161.json` (The Shawshank Redemption)

**Series Episode:** `http://localhost:7000/stream/series/tt0944947:1:1.json` (Game of Thrones S01E01)

## Stream Format

Each stream includes:
- `name`: "DMM | {size} | S:{seeders} ✓" (✓ = cached on Real-Debrid)
- `title`: Release title
- `infoHash`: Torrent info hash
- `url`: Magnet link
- `behaviorHints`: BingGroup for episode grouping, notWebReady=true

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
- `BASE_URL` - Public URL for manifest (default: http://localhost:7000)

## Limitations

- No DMM Torznab API features (requires sponsor key)
- Relies on Torrentio/Peerflix uptime
- Cache status only for Real-Debrid (RD+ prefix)
- Metadata fetched from TMDB by Stremio, not DMM

## Credits

Based on the keyless DMM implementation from [TorrentRSS](https://github.com/andcode/TorrentRSS) Android app.
Uses free addons: [Torrentio](https://torrentio.strem.fun) and [Peerflix](https://addon.peerflix.mov).