import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  ADDONS,
  buildStreamUrl,
  parseStreams
} from './dmm-keyless.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json());

const MANIFEST = JSON.parse(readFileSync(join(__dirname, 'manifest.json'), 'utf-8'));
const BASE_URL = process.env.BASE_URL || 'http://localhost:7000';

async function fetchJson(url, label = 'request') {
  const res = await fetch(url, {
    headers: { Accept: 'application/json,text/plain,*/*;q=0.8' }
  });
  if (res.status === 429) throw new Error('Rate limited');
  if (res.status === 401 || res.status === 403) throw new Error('Unauthorized');
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${label}`);
  return res.text();
}

function makeStream(item) {
  return {
    name: `${item.sourceName} | ${item.formattedSize} | S:${item.seeders} ${item.cachedBy.length ? '✓' : ''}`,
    title: item.title,
    infoHash: item.magnetUrl.match(/btih:([^&]+)/)?.[1],
    url: item.magnetUrl,
    behaviorHints: {
      bingeGroup: item.id,
      filename: item.title,
      notWebReady: true
    }
  };
}

app.get('/manifest.json', (req, res) => {
  res.json({
    ...MANIFEST,
    resources: ['stream', 'meta'],
    types: ['movie', 'series']
  });
});

app.get('/stream/:type/:id.json', async (req, res) => {
  try {
    const { type, id } = req.params;
    const imdbId = id.split(':')[0];
    const season = id.split(':')[1] ? parseInt(id.split(':')[1]) : null;
    const episode = id.split(':')[2] ? parseInt(id.split(':')[2]) : null;

    if (!/^tt\d+$/.test(imdbId)) {
      return res.json({ streams: [] });
    }

    const allItems = [];
    for (const addon of ADDONS) {
      try {
        const streamUrl = buildStreamUrl(addon.baseUrl, imdbId, type, season, episode);
        const body = await fetchJson(streamUrl, `${addon.name} stream`);
        const items = parseStreams(body, { id: 'dmm', name: 'DMM' }, imdbId, true, false, null);
        allItems.push(...items);
      } catch (err) {
        console.warn(`${addon.name} failed:`, err.message);
      }
    }

    const merged = allItems.reduce((acc, item) => {
      const existing = acc.get(item.id);
      if (!existing) acc.set(item.id, item);
      else {
        acc.set(item.id, {
          ...existing,
          seeders: Math.max(existing.seeders, item.seeders),
          cachedBy: [...new Set([...existing.cachedBy, ...item.cachedBy])]
        });
      }
      return acc;
    }, new Map());

    const streams = Array.from(merged.values())
      .sort((a, b) => b.seeders - a.seeders || b.sizeBytes - a.sizeBytes)
      .map(makeStream);

    res.json({ streams });
  } catch (err) {
    console.error('Stream error:', err);
    res.json({ streams: [] });
  }
});

app.get('/meta/:type/:id.json', (req, res) => {
  const { type, id } = req.params;
  const imdbId = id.split(':')[0];

  if (!/^tt\d+$/.test(imdbId)) {
    return res.json({ meta: null });
  }

  res.json({ meta: null });
});

const PORT = process.env.PORT || 7000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`DMM Keyless Stremio addon running at ${BASE_URL}`);
  console.log(`Manifest: ${BASE_URL}/manifest.json`);
});