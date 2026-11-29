import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  ADDONS,
  buildStreamUrl,
  parseStreams,
  mergeItems
} from './dmm-keyless.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();

// Render (and most clouds) terminate TLS at their proxy: trust X-Forwarded-* headers.
app.set('trust proxy', 1);

app.use(cors({
  origin: '*',
  methods: ['GET', 'OPTIONS'],
  allowedHeaders: ['*'],
  credentials: false
}));

app.use(express.json());

const MANIFEST_BASE = JSON.parse(readFileSync(join(__dirname, 'manifest.json'), 'utf-8'));

const RESOLUTION_RANK = { '480p': 480, '720p': 720, '1080p': 1080, '2160p': 2160, '4k': 2160 };

/* ------------------------------------------------------------------ *
 * Configuration helpers
 * ------------------------------------------------------------------ */

function getDefaultConfig() {
  return {
    display: {
      showResolution: true,
      showSourceQuality: true,
      showCodec: true,
      showSize: true,
      showSeeders: true,
      showFilename: true,
      showCacheIndicator: true
    },
    sorting: {
      mode: 'cache-seeders',
      limit: 100
    },
    debrid: {
      showRealDebrid: true,
      showAllDebrid: false,
      showTorBox: false,
      showPremiumize: false,
      showDebridLink: false,
      showOffcloud: false,
      showHighway: false,
      hideUncached: false,
      prioritizeCached: true
    },
    filters: {
      minResolution: '',
      maxResolution: '',
      excludeKeywords: 'CAM,TS,TC,SCREENER,3D,HDCAM,WORKPRINT',
      languageExclude: '',
      timeoutMs: 7000
    }
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  const out = isPlainObject(base) ? { ...base } : base;
  if (!isPlainObject(override)) return out;
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function decodeConfig(configParam) {
  const defaults = getDefaultConfig();
  if (!configParam) return defaults;

  let raw = configParam;
  try {
    raw = decodeURIComponent(configParam);
  } catch {
    raw = configParam;
  }

  // Try Base64URL first (what the /configure page generates)
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf-8');
    if (json.trim().startsWith('{')) return deepMerge(defaults, JSON.parse(json));
  } catch {
    /* ignore */
  }

  // Fallback: raw URL-encoded JSON
  try {
    if (raw.trim().startsWith('{')) return deepMerge(defaults, JSON.parse(raw));
  } catch {
    /* ignore */
  }

  return defaults;
}

function getBaseUrl(req) {
  const host = req.get('host') || `localhost:${process.env.PORT || 7000}`;
  const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i.test(host);
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();

  let proto;
  if (isLocal) {
    proto = 'http';
  } else if (forwarded === 'https' || req.secure) {
    proto = 'https';
  } else {
    // Public host without a trustworthy scheme: never emit http:// for Stremio.
    proto = 'https';
  }
  return `${proto}://${host}`;
}

/* ------------------------------------------------------------------ *
 * Stream metadata helpers
 * ------------------------------------------------------------------ */

function extractMeta(title) {
  const text = title || '';
  const upper = text.toUpperCase();

  let resolution = null;
  const resMatch = upper.match(/(\d{3,4}P|\b4K\b)/);
  if (resMatch) resolution = resMatch[1] === '4K' ? '4K' : resMatch[1].toLowerCase();

  let source = null;
  if (/REMUX/.test(upper)) source = 'REMUX';
  else if (/BLU-?RAY|BDRIP|BRRIP/.test(upper)) source = 'BluRay';
  else if (/WEB-?DL/.test(upper)) source = 'WEB-DL';
  else if (/WEB-?RIP/.test(upper)) source = 'WEBRip';
  else if (/HDTV/.test(upper)) source = 'HDTV';
  else if (/DVD-?RIP|DVDRIP/.test(upper)) source = 'DVDRip';
  else if (/HDCAM|\bCAM\b/.test(upper)) source = 'CAM';

  let codec = null;
  if (/X265|H\.?265|HEVC/.test(upper)) codec = 'x265/HEVC';
  else if (/X264|H\.?264|AVC/.test(upper)) codec = 'x264/AVC';
  else if (/AV1/.test(upper)) codec = 'AV1';
  else if (/VP9/.test(upper)) codec = 'VP9';

  return { resolution, source, codec };
}

function resolutionRank(resolution) {
  if (!resolution) return null;
  const key = String(resolution).toLowerCase();
  if (RESOLUTION_RANK[key] != null) return RESOLUTION_RANK[key];
  const match = key.match(/(\d{3,4})/);
  return match ? parseInt(match[1], 10) : null;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildKeywordRegexes(csv) {
  if (!csv) return [];
  return csv
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((keyword) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(keyword)}([^a-z0-9]|$)`, 'i'));
}

function passesFilters(item, config, excludeRegexes, languageRegexes) {
  const title = item.title || '';

  if (config.debrid.hideUncached && !(item.cachedBy && item.cachedBy.length)) {
    return false;
  }

  // Word-boundary matching so "TS" does NOT match "DTS" and "CAM" does not match "Camera".
  if (excludeRegexes.some((re) => re.test(title))) return false;
  if (languageRegexes.some((re) => re.test(title))) return false;

  const rank = resolutionRank(extractMeta(title).resolution);
  if (rank != null) {
    const minRank = resolutionRank(config.filters.minResolution);
    const maxRank = resolutionRank(config.filters.maxResolution);
    if (minRank != null && rank < minRank) return false;
    if (maxRank != null && rank > maxRank) return false;
  }

  return true;
}

function sortItems(items, config) {
  const mode = config.sorting.mode;
  const cached = (item) => (item.cachedBy && item.cachedBy.length ? 1 : 0);

  return [...items].sort((a, b) => {
    switch (mode) {
      case 'cache-seeders':
        return cached(b) - cached(a) || b.seeders - a.seeders || b.sizeBytes - a.sizeBytes;
      case 'cache-size':
        return cached(b) - cached(a) || b.sizeBytes - a.sizeBytes || b.seeders - a.seeders;
      case 'seeders':
        return b.seeders - a.seeders || b.sizeBytes - a.sizeBytes;
      case 'size':
        return b.sizeBytes - a.sizeBytes || b.seeders - a.seeders;
      default:
        return cached(b) - cached(a) || b.seeders - a.seeders;
    }
  });
}

function buildName(item, config) {
  const { resolution, source, codec } = extractMeta(item.title);
  const display = config.display;
  const parts = [];

  if (display.showResolution && resolution) parts.push(resolution);
  if (display.showSourceQuality && source) parts.push(source);
  if (display.showCodec && codec) parts.push(codec);
  if (display.showSize && item.formattedSize) parts.push(item.formattedSize);
  if (display.showSeeders) parts.push(`S:${item.seeders}`);
  if (display.showCacheIndicator && item.cachedBy && item.cachedBy.length) parts.push('✓');

  return parts.length ? parts.join(' | ') : 'DMM';
}

function buildTitle(item, config) {
  let title = item.title || '';
  if (config.display.showFilename && item.filename && !title.includes(item.filename)) {
    title = `${title}\n${item.filename}`;
  }
  return title;
}

function makeStream(item, config) {
  const stream = {
    name: buildName(item, config),
    title: buildTitle(item, config),
    behaviorHints: {
      bingeGroup: `dmm|${item.infoHash}|${item.id}`,
      filename: item.filename || item.title,
      notWebReady: true
    }
  };

  if (item.infoHash) {
    stream.infoHash = item.infoHash;
    if (item.fileIdx != null) stream.fileIdx = item.fileIdx;
  } else if (item.magnetUrl) {
    stream.url = item.magnetUrl;
  }

  return stream;
}

/* ------------------------------------------------------------------ *
 * Network
 * ------------------------------------------------------------------ */

async function fetchJsonWithTimeout(url, label, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json,text/plain,*/*;q=0.8' },
      signal: controller.signal
    });
    if (res.status === 429) throw new Error('Rate limited');
    if (res.status === 401 || res.status === 403) throw new Error('Unauthorized');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`Timeout (${timeoutMs}ms) for ${label}`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ *
 * Manifest
 * ------------------------------------------------------------------ */

function makeManifest() {
  return {
    ...MANIFEST_BASE,
    resources: ['stream'],
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
    catalogs: [],
    behaviorHints: { configurable: true, configurationRequired: false }
  };
}

/* ------------------------------------------------------------------ *
 * Configure page
 * ------------------------------------------------------------------ */

function makeConfigureHtml(configParam, baseUrl) {
  const config = configParam ? decodeConfig(configParam) : getDefaultConfig();
  const encodedConfig = configParam || Buffer.from(JSON.stringify(config)).toString('base64url');
  const manifestUrl = `/${encodedConfig}/manifest.json`;
  const fullManifestUrl = `${baseUrl}${manifestUrl}`;
  const stremioUrl = `stremio://${fullManifestUrl.replace(/^https?:\/\//, '')}`;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DMM Keyless - Configuration</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0d1117; color: #c9d1d9; line-height: 1.6; padding: 20px; max-width: 800px; margin: 0 auto; }
    h1 { color: #58a6ff; margin-bottom: 8px; font-size: 1.8rem; }
    .subtitle { color: #8b949e; margin-bottom: 24px; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 20px; margin-bottom: 20px; }
    h2 { color: #58a6ff; margin-bottom: 16px; font-size: 1.2rem; display: flex; align-items: center; gap: 8px; }
    .section { margin-bottom: 16px; }
    .section:last-child { margin-bottom: 0; }
    label { display: flex; align-items: center; gap: 10px; cursor: pointer; padding: 8px 0; font-size: 0.95rem; }
    label:hover { color: #fff; }
    input[type="checkbox"] { width: 18px; height: 18px; accent-color: #58a6ff; }
    input[type="text"], input[type="number"], select, textarea {
      background: #0d1117; border: 1px solid #30363d; color: #c9d1d9; padding: 8px 12px; border-radius: 6px;
      font-size: 0.9rem; width: 100%; max-width: 300px;
    }
    input[type="text"]:focus, input[type="number"]:focus, select:focus, textarea:focus {
      outline: none; border-color: #58a6ff; box-shadow: 0 0 0 3px rgba(88, 166, 255, 0.15);
    }
    .row { display: flex; gap: 16px; flex-wrap: wrap; align-items: end; }
    .row > div { flex: 1; min-width: 200px; }
    .btn { display: inline-flex; align-items: center; gap: 8px; padding: 12px 24px; border-radius: 6px; font-size: 1rem; font-weight: 600; text-decoration: none; cursor: pointer; border: none; transition: all 0.2s; }
    .btn-primary { background: #238636; color: #fff; }
    .btn-primary:hover { background: #2ea043; }
    .btn-secondary { background: #30363d; color: #c9d1d9; border: 1px solid #30363d; }
    .btn-secondary:hover { background: #3d444d; }
    .btn-group { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 16px; }
    .url-box { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 12px; font-family: monospace; font-size: 0.85rem; word-break: break-all; margin: 12px 0; position: relative; }
    .url-box code { color: #a5d6ff; }
    .copy-btn { position: absolute; top: 8px; right: 8px; background: #30363d; border: 1px solid #30363d; color: #c9d1d9; padding: 4px 10px; border-radius: 4px; font-size: 0.75rem; cursor: pointer; }
    .copy-btn:hover { background: #3d444d; }
    .copy-btn.copied { background: #238636; border-color: #238636; }
    .hint { color: #8b949e; font-size: 0.85rem; margin-top: 4px; }
    .config-preview { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 12px; font-family: monospace; font-size: 0.75rem; max-height: 200px; overflow: auto; margin-top: 12px; }
    select { appearance: none; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238b949e' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 10px center; padding-right: 36px; }
    .toggle-group { display: flex; flex-wrap: wrap; gap: 12px; }
    .toggle-group label { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 8px 14px; }
    .toggle-group label:hover { border-color: #58a6ff; }
    .toggle-group input[type="checkbox"]:checked + span { color: #58a6ff; }
    @media (max-width: 600px) { .row { flex-direction: column; } .row > div { width: 100%; } }
  </style>
</head>
<body>
  <h1>🎬 DMM Keyless Configuration</h1>
  <p class="subtitle">Configure your Debrid Media Manager addon for Stremio</p>

  <div class="card">
    <h2>📋 Generated URLs</h2>
    <p class="hint">Copy the Manifest URL or click "Install in Stremio" to add directly. The URL is always HTTPS.</p>
    <div class="url-box">
      <strong>Manifest URL:</strong><br>
      <code id="manifestUrl">${fullManifestUrl}</code>
      <button class="copy-btn" onclick="copyToClipboard('manifestUrl', this)">Copy</button>
    </div>
    <div class="btn-group">
      <a class="btn btn-primary" id="installLink" href="${stremioUrl}" target="_blank">📥 Install in Stremio</a>
      <button class="btn btn-secondary" onclick="copyToClipboard('manifestUrl', this)">📋 Copy Manifest URL</button>
    </div>
  </div>

  <form id="configForm">
    <div class="card">
      <h2>🎨 Display Options</h2>
      <p class="hint">Choose which information appears in stream titles.</p>
      <div class="toggle-group">
        <label><input type="checkbox" name="display.showResolution" ${config.display.showResolution ? 'checked' : ''}><span>Resolution (4K, 1080p, 720p...)</span></label>
        <label><input type="checkbox" name="display.showSourceQuality" ${config.display.showSourceQuality ? 'checked' : ''}><span>Source Quality (REMUX, BDRip, WEB-DL...)</span></label>
        <label><input type="checkbox" name="display.showCodec" ${config.display.showCodec ? 'checked' : ''}><span>Video Codec (x265/HEVC, x264/AVC, AV1...)</span></label>
        <label><input type="checkbox" name="display.showSize" ${config.display.showSize ? 'checked' : ''}><span>File Size (GB/MB)</span></label>
        <label><input type="checkbox" name="display.showSeeders" ${config.display.showSeeders ? 'checked' : ''}><span>Seeders Count</span></label>
        <label><input type="checkbox" name="display.showFilename" ${config.display.showFilename ? 'checked' : ''}><span>Release Filename</span></label>
        <label><input type="checkbox" name="display.showCacheIndicator" ${config.display.showCacheIndicator ? 'checked' : ''}><span>Cache Indicator (✓)</span></label>
      </div>
    </div>

    <div class="card">
      <h2>🔀 Sorting & Limits</h2>
      <div class="row">
        <div>
          <label for="sortMode">Sort Mode</label>
          <select id="sortMode" name="sorting.mode">
            <option value="cache-seeders" ${config.sorting.mode === 'cache-seeders' ? 'selected' : ''}>Cache first, then Seeders ↓</option>
            <option value="cache-size" ${config.sorting.mode === 'cache-size' ? 'selected' : ''}>Cache first, then Size ↓</option>
            <option value="seeders" ${config.sorting.mode === 'seeders' ? 'selected' : ''}>Seeders ↓</option>
            <option value="size" ${config.sorting.mode === 'size' ? 'selected' : ''}>File Size ↓</option>
          </select>
        </div>
        <div>
          <label for="streamLimit">Max Streams</label>
          <input type="number" id="streamLimit" name="sorting.limit" min="10" max="500" step="10" value="${config.sorting.limit}">
        </div>
      </div>
      <p class="hint">Set to 100-200 for best performance. Lower = faster loading in Stremio.</p>
    </div>

    <div class="card">
      <h2>☁️ Debrid / Cache</h2>
      <p class="hint">Configure cache indicators and filtering. Note: Free addons (Torrentio/Peerflix) primarily expose Real-Debrid cache.</p>
      <div class="toggle-group">
        <label><input type="checkbox" name="debrid.showRealDebrid" ${config.debrid.showRealDebrid ? 'checked' : ''}><span>Real-Debrid ✓</span></label>
        <label><input type="checkbox" name="debrid.showAllDebrid" ${config.debrid.showAllDebrid ? 'checked' : ''}><span>AllDebrid</span></label>
        <label><input type="checkbox" name="debrid.showTorBox" ${config.debrid.showTorBox ? 'checked' : ''}><span>TorBox</span></label>
        <label><input type="checkbox" name="debrid.showPremiumize" ${config.debrid.showPremiumize ? 'checked' : ''}><span>Premiumize</span></label>
        <label><input type="checkbox" name="debrid.showDebridLink" ${config.debrid.showDebridLink ? 'checked' : ''}><span>Debrid-Link</span></label>
        <label><input type="checkbox" name="debrid.showOffcloud" ${config.debrid.showOffcloud ? 'checked' : ''}><span>Offcloud</span></label>
        <label><input type="checkbox" name="debrid.showHighway" ${config.debrid.showHighway ? 'checked' : ''}><span>Highway</span></label>
      </div>
      <div class="toggle-group" style="margin-top: 12px;">
        <label><input type="checkbox" name="debrid.hideUncached" ${config.debrid.hideUncached ? 'checked' : ''}><span>Hide uncached streams (only show ✓)</span></label>
        <label><input type="checkbox" name="debrid.prioritizeCached" ${config.debrid.prioritizeCached ? 'checked' : ''}><span>Prioritize cached in sorting</span></label>
      </div>
    </div>

    <div class="card">
      <h2>🔍 Filters</h2>
      <div class="row">
        <div>
          <label for="minRes">Min Resolution</label>
          <select id="minRes" name="filters.minResolution">
            <option value="" ${!config.filters.minResolution ? 'selected' : ''}>Any</option>
            <option value="480p" ${config.filters.minResolution === '480p' ? 'selected' : ''}>480p</option>
            <option value="720p" ${config.filters.minResolution === '720p' ? 'selected' : ''}>720p</option>
            <option value="1080p" ${config.filters.minResolution === '1080p' ? 'selected' : ''}>1080p</option>
            <option value="2160p" ${config.filters.minResolution === '2160p' ? 'selected' : ''}>4K / 2160p</option>
          </select>
        </div>
        <div>
          <label for="maxRes">Max Resolution</label>
          <select id="maxRes" name="filters.maxResolution">
            <option value="" ${!config.filters.maxResolution ? 'selected' : ''}>Any</option>
            <option value="480p" ${config.filters.maxResolution === '480p' ? 'selected' : ''}>480p</option>
            <option value="720p" ${config.filters.maxResolution === '720p' ? 'selected' : ''}>720p</option>
            <option value="1080p" ${config.filters.maxResolution === '1080p' ? 'selected' : ''}>1080p</option>
            <option value="2160p" ${config.filters.maxResolution === '2160p' ? 'selected' : ''}>4K / 2160p</option>
          </select>
        </div>
      </div>
      <div class="section">
        <label for="excludeKeywords">Exclude Keywords (comma-separated)</label>
        <input type="text" id="excludeKeywords" name="filters.excludeKeywords" value="${config.filters.excludeKeywords}" placeholder="CAM, TS, 3D, SCREENER...">
        <p class="hint">Whole-word match: "TS" will not remove "DTS". Streams containing these words will be hidden.</p>
      </div>
      <div class="section">
        <label for="languageExclude">Exclude Languages (comma-separated)</label>
        <input type="text" id="languageExclude" name="filters.languageExclude" value="${config.filters.languageExclude}" placeholder="HINDI, TAMIL, KOREAN...">
        <p class="hint">Streams with these language indicators will be filtered out.</p>
      </div>
      <div class="row">
        <div>
          <label for="timeoutMs">Request Timeout (ms)</label>
          <input type="number" id="timeoutMs" name="filters.timeoutMs" min="3000" max="15000" step="1000" value="${config.filters.timeoutMs}">
        </div>
      </div>
      <p class="hint">Timeout per source (Torrentio, Peerflix), fetched in parallel. Keep ≤ 8000ms so Stremio does not time out.</p>
    </div>

    <div class="btn-group">
      <button type="submit" class="btn btn-primary">💾 Save & Generate New URL</button>
      <button type="button" class="btn btn-secondary" onclick="resetToDefaults()">🔄 Reset to Defaults</button>
    </div>
  </form>

  <div class="card">
    <h2>📦 Current Config (JSON)</h2>
    <div class="config-preview" id="configPreview">${JSON.stringify(config, null, 2)}</div>
  </div>

  <script>
    function getFormConfig() {
      const form = document.getElementById('configForm');
      const data = new FormData(form);
      const config = getDefaultConfig();
      for (const [key, value] of data.entries()) {
        setNested(config, key, value);
      }
      return config;
    }

    function getDefaultConfig() {
      return {
        display: { showResolution: true, showSourceQuality: true, showCodec: true, showSize: true, showSeeders: true, showFilename: true, showCacheIndicator: true },
        sorting: { mode: 'cache-seeders', limit: 100 },
        debrid: { showRealDebrid: true, showAllDebrid: false, showTorBox: false, showPremiumize: false, showDebridLink: false, showOffcloud: false, showHighway: false, hideUncached: false, prioritizeCached: true },
        filters: { minResolution: '', maxResolution: '', excludeKeywords: 'CAM,TS,TC,SCREENER,3D,HDCAM,WORKPRINT', languageExclude: '', timeoutMs: 7000 }
      };
    }

    function setNested(obj, path, value) {
      const keys = path.split('.');
      let current = obj;
      for (let i = 0; i < keys.length - 1; i++) {
        current = current[keys[i]];
      }
      const lastKey = keys[keys.length - 1];
      if (value === 'on') current[lastKey] = true;
      else if (value === 'off' || value === '') current[lastKey] = false;
      else if (!isNaN(value) && value !== '') current[lastKey] = Number(value);
      else current[lastKey] = value;
    }

    function encodeConfig(config) {
      return btoa(JSON.stringify(config)).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=/g, '');
    }

    document.getElementById('configForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const config = getFormConfig();
      const encoded = encodeConfig(config);
      const origin = window.location.origin;
      const newUrl = origin + '/' + encoded + '/manifest.json';
      document.getElementById('manifestUrl').textContent = newUrl;
      document.getElementById('installLink').href = 'stremio://' + newUrl.replace(/^https?:\\/\\//, '');
      document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
      showToast('Configuration saved! New manifest URL generated above.');
    });

    function copyToClipboard(elementId, btn) {
      const text = document.getElementById(elementId).textContent;
      navigator.clipboard.writeText(text).then(() => {
        btn.textContent = 'Copied!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
      });
    }

    function resetToDefaults() {
      const config = getDefaultConfig();
      populateForm(config);
      document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
      showToast('Reset to defaults. Click Save to apply.');
    }

    function populateForm(config) {
      const form = document.getElementById('configForm');
      for (const [key, value] of Object.entries(config)) {
        if (typeof value === 'object') {
          for (const [subKey, subValue] of Object.entries(value)) {
            const input = form.querySelector('[name="' + key + '.' + subKey + '"]');
            if (input) {
              if (input.type === 'checkbox') input.checked = subValue;
              else input.value = subValue;
            }
          }
        }
      }
    }

    function showToast(msg) {
      const toast = document.createElement('div');
      toast.textContent = msg;
      toast.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#238636;color:#fff;padding:12px 20px;border-radius:6px;z-index:9999;animation:slideIn 0.3s';
      document.body.appendChild(toast);
      setTimeout(() => { toast.style.animation = 'slideOut 0.3s'; setTimeout(() => toast.remove(), 300); }, 3000);
    }

    const style = document.createElement('style');
    style.textContent = '@keyframes slideIn{from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}}@keyframes slideOut{from{transform:translateX(0);opacity:1}to{transform:translateX(100%);opacity:0}}';
    document.head.appendChild(style);
  </script>
</body>
</html>`;
}

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

app.get('/manifest.json', (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=3600'
  });
  res.json(makeManifest());
});

app.get('/:config/manifest.json', (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=3600'
  });
  res.json(makeManifest());
});

app.get('/configure', (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache'
  });
  res.send(makeConfigureHtml(null, getBaseUrl(req)));
});

app.get('/:config/configure', (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache'
  });
  res.send(makeConfigureHtml(req.params.config, getBaseUrl(req)));
});

async function handleStreamRequest(req, res, config, configParam) {
  const startedAt = Date.now();
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json; charset=utf-8'
  });

  try {
    const { type, id } = req.params;
    const parts = id.split(':');
    const imdbId = parts[0];
    const season = parts[1] ? parseInt(parts[1], 10) : null;
    const episode = parts[2] ? parseInt(parts[2], 10) : null;
    const label = configParam ? 'custom' : 'default';

    if (!/^tt\d+$/.test(imdbId)) {
      console.log(`[stream] ${label} ${type}/${id} -> invalid id, returning []`);
      return res.json({ streams: [] });
    }

    const timeoutMs = Math.min(Math.max(Number(config.filters.timeoutMs) || 7000, 2000), 15000);
    console.log(`[stream] ${label} ${type}/${id} timeout=${timeoutMs}ms sort=${config.sorting.mode} limit=${config.sorting.limit} hideUncached=${config.debrid.hideUncached}`);

    const settled = await Promise.allSettled(
      ADDONS.map(async (addon) => {
        const streamUrl = buildStreamUrl(addon.baseUrl, imdbId, type, season, episode);
        const body = await fetchJsonWithTimeout(streamUrl, addon.name, timeoutMs);
        const items = parseStreams(body, { id: 'dmm', name: 'DMM' }, imdbId, true, false, null);
        return { name: addon.name, items };
      })
    );

    const perSource = [];
    let all = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        perSource.push(`${result.value.name}=${result.value.items.length}`);
        all = all.concat(result.value.items);
      } else {
        perSource.push(`failed(${result.reason && result.reason.message ? result.reason.message : result.reason})`);
      }
    }

    const merged = mergeItems(all);
    const excludeRegexes = buildKeywordRegexes(config.filters.excludeKeywords);
    const languageRegexes = buildKeywordRegexes(config.filters.languageExclude);

    let filtered = merged.filter((item) => passesFilters(item, config, excludeRegexes, languageRegexes));
    filtered = sortItems(filtered, config);
    if (config.sorting.limit > 0) filtered = filtered.slice(0, config.sorting.limit);

    const streams = filtered.map((item) => makeStream(item, config));

    console.log(`[stream] ${label} sources[${perSource.join(', ')}] merged=${merged.length} filtered=${filtered.length} returned=${streams.length} in ${Date.now() - startedAt}ms`);

    res.json({ streams });
  } catch (err) {
    console.error(`[stream] error after ${Date.now() - startedAt}ms:`, err);
    res.json({ streams: [] });
  }
}

app.get('/stream/:type/:id.json', (req, res) => {
  handleStreamRequest(req, res, getDefaultConfig(), null);
});

app.get('/:config/stream/:type/:id.json', (req, res) => {
  handleStreamRequest(req, res, decodeConfig(req.params.config), req.params.config);
});

app.get('/meta/:type/:id.json', (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json; charset=utf-8'
  });
  res.json({ meta: null });
});

app.get('/:config/meta/:type/:id.json', (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json; charset=utf-8'
  });
  res.json({ meta: null });
});

const PORT = process.env.PORT || 7000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`DMM Keyless Stremio addon running on port ${PORT}`);
  console.log(`Manifest:   http://localhost:${PORT}/manifest.json`);
  console.log(`Configure:  http://localhost:${PORT}/configure`);
});