import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  ADDONS,
  buildStreamRequests,
  parseStreamsDetailed,
  mergeItems
} from './dmm-keyless.js';
import { DEBRID_SERVICES, checkCacheForHashes } from './debrid.js';
import { resolveDebridStream, supportsResolve } from './resolve.js';
import { detectLanguages, detectSubtitles } from './metadata.js';
import { sortItems as sortByMode } from './sorting.js';
import { createFilter, resolutionRank } from './filters.js';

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
      showCacheIndicator: true,
      showUncachedIndicator: false,
      showAudioLanguages: true,
      showSubtitles: true,
      showHdr: true,
      showAudioFormat: true,
      showDuration: true,
      showPackInfo: true
    },
    sorting: {
      mode: 'cache-seeders',
      limit: 0
    },
    debrid: {
      hideUncached: false,
      prioritizeCached: true,
      services: {
        realdebrid: { enabled: true, apiKey: '' },
        alldebrid: { enabled: false, apiKey: '' },
        torbox: { enabled: false, apiKey: '' },
        premiumize: { enabled: false, apiKey: '' },
        debridlink: { enabled: false, apiKey: '' },
        offcloud: { enabled: false, apiKey: '' },
        highway: { enabled: false, apiKey: '' }
      }
    },
    filters: {
      minResolution: '',
      maxResolution: '',
      excludeKeywords: '3D',
      languageExclude: '',
      audioLanguageInclude: '',
      audioLanguageExclude: '',
      subtitleLanguageInclude: '',
      subtitleLanguageExclude: '',
      only4k: false,
      only1080p: false,
      remuxOnly: false,
      hdrOnly: false,
      excludeCam: true,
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
  if (!configParam) {
    console.log('[DMM] decodeConfig: no configParam provided');
    return defaults;
  }

  console.log('[DMM] decodeConfig input length:', configParam.length);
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
    console.log('[DMM] decodeConfig decoded JSON length:', json.length);
    if (json.trim().startsWith('{')) {
      const merged = deepMerge(defaults, JSON.parse(json));
      console.log('[DMM] decodeConfig services:', Object.entries(merged.debrid.services || {})
        .filter(([, value]) => value && value.enabled)
        .map(([id, value]) => `${id}:${value.apiKey ? 'SET' : 'EMPTY'}`)
        .join(',') || 'none');
      return merged;
    }
  } catch (e) {
    console.log('[DMM] decodeConfig base64 decode error:', e.message);
  }

  // Fallback: raw URL-encoded JSON
  try {
    if (raw.trim().startsWith('{')) {
      const merged = deepMerge(defaults, JSON.parse(raw));
      console.log('[DMM] decodeConfig fallback services:', Object.entries(merged.debrid.services || {})
        .filter(([, value]) => value && value.enabled)
        .map(([id, value]) => `${id}:${value.apiKey ? 'SET' : 'EMPTY'}`)
        .join(',') || 'none');
      return merged;
    }
  } catch (e) {
    console.log('[DMM] decodeConfig fallback error:', e.message);
  }

  console.log('[DMM] decodeConfig returning defaults');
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

function getEnabledDebridServices(config) {
  const servicesConfig = (config.debrid && config.debrid.services) || {};
  const enabled = [];
  console.log('[DMM] getEnabledDebridServices: servicesConfig keys:', Object.keys(servicesConfig));
  for (const [id, definition] of Object.entries(DEBRID_SERVICES)) {
    const serviceConfig = servicesConfig[id];
    console.log('[DMM] Checking service:', id, 'config:', serviceConfig
      ? { enabled: !!serviceConfig.enabled, apiKey: serviceConfig.apiKey ? 'SET' : 'EMPTY' }
      : 'none');
    if (serviceConfig && serviceConfig.enabled && typeof serviceConfig.apiKey === 'string' && serviceConfig.apiKey.trim()) {
      enabled.push({ id, apiKey: serviceConfig.apiKey.trim(), service: definition });
      console.log('[DMM] Enabled service:', id);
    }
  }
  console.log('[DMM] Enabled services:', enabled.map(s => s.id));
  return enabled;
}

function resolveLimit(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || /^(0|unlimited|all|infinity|∞)$/i.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Stream metadata helpers
 * ------------------------------------------------------------------ */

function extractMeta(text) {
  const source = text || '';
  const upper = source.toUpperCase();

  let resolution = null;
  const resMatch = upper.match(/(\d{3,4}P|\b4K\b)/);
  if (resMatch) resolution = resMatch[1] === '4K' ? '4K' : resMatch[1].toLowerCase();

  let sourceQuality = null;
  if (/REMUX/.test(upper)) sourceQuality = 'REMUX';
  else if (/BLU-?RAY|BDRIP|BRRIP/.test(upper)) sourceQuality = 'BluRay';
  else if (/WEB-?DL/.test(upper)) sourceQuality = 'WEB-DL';
  else if (/WEB-?RIP/.test(upper)) sourceQuality = 'WEBRip';
  else if (/HDTV/.test(upper)) sourceQuality = 'HDTV';
  else if (/DVD-?RIP|DVDRIP/.test(upper)) sourceQuality = 'DVDRip';
  else if (/HDCAM|\bCAM\b/.test(upper)) sourceQuality = 'CAM';

  let codec = null;
  if (/X265|H\.?265|HEVC/.test(upper)) codec = 'x265/HEVC';
  else if (/X264|H\.?264|AVC/.test(upper)) codec = 'x264/AVC';
  else if (/AV1/.test(upper)) codec = 'AV1';
  else if (/VP9/.test(upper)) codec = 'VP9';

  return { resolution, sourceQuality, codec };
}

function detectHdr(upper) {
  const tags = [];
  if (/\bDOLBY[ .]?VISION\b|\bDOVI\b|\bDV\b/.test(upper)) tags.push('DV');
  if (/\bHDR10\+/.test(upper)) tags.push('HDR10+');
  else if (/\bHDR10\b|\bHDR\b/.test(upper)) tags.push('HDR10');
  if (/\bHLG\b/.test(upper)) tags.push('HLG');
  return [...new Set(tags)].join(' | ') || null;
}

function detectAudio(upper) {
  let format = null;
  if (/DTS[ ._-]?HD[ ._-]?MA|DTS-HDMA/.test(upper)) format = 'DTS-HD MA';
  else if (/DTS[ .:]?X\b/.test(upper)) format = 'DTS:X';
  else if (/TRUE[ ._-]?HD/.test(upper)) format = 'TrueHD';
  else if (/\bATMOS\b/.test(upper)) format = 'Atmos';
  else if (/\bEAC3\b|E-AC3|\bDD\+\b|\bDDP/.test(upper)) format = 'EAC3';
  else if (/\bAC3\b/.test(upper)) format = 'AC3';
  else if (/\bDTS\b/.test(upper)) format = 'DTS';
  else if (/\bAAC\b/.test(upper)) format = 'AAC';
  else if (/\bOPUS\b/.test(upper)) format = 'Opus';
  else if (/\bFLAC\b/.test(upper)) format = 'FLAC';

  if (format === 'TrueHD' && /\bATMOS\b/.test(upper)) format = 'TrueHD Atmos';

  const channels = upper.match(/\b([257])[.\s]([01])(?![0-9])/);
  const layout = channels ? `${channels[1]}.${channels[2]}` : null;

  if (format && layout) return `${format} ${layout}`;
  return format || layout || null;
}

function detectDuration(text) {
  let match = text.match(/\b(\d{1,2})\s*h\s*(\d{1,2})\s*m?\b/i);
  if (match) return `${parseInt(match[1], 10)}h ${String(parseInt(match[2], 10)).padStart(2, '0')}m`;

  match = text.match(/\b(\d{1,2}):(\d{2}):(\d{2})\b/);
  if (match) return `${parseInt(match[1], 10)}h ${String(parseInt(match[2], 10)).padStart(2, '0')}m`;

  match = text.match(/\b(\d{2,3})\s*min\b/i);
  if (match) {
    const total = parseInt(match[1], 10);
    return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
  }
  return null;
}

function detectPack(upper) {
  const range = upper.match(/\bS(\d{1,2})\s*-\s*S?(\d{1,2})\b/);
  if (range) return `S${range[1]}-S${range[2]}`;
  const named = upper.match(/\b(?:COMPLETE|BOXSET|COLLECTION|TRILOGY|SAGA)\b/);
  if (named) return named[0];
  if (/\bPACK\b/.test(upper)) return 'PACK';
  if (/\bCHAPTERS?\b/.test(upper)) return 'Chapters';
  return null;
}

function extractRichMeta(text) {
  const source = text || '';
  const upper = source.toUpperCase();
  return {
    languages: detectLanguages(source),
    subtitles: detectSubtitles(source),
    hdr: detectHdr(upper),
    audio: detectAudio(upper),
    duration: detectDuration(source),
    pack: detectPack(upper)
  };
}

function isCached(item, config) {
  if (config._hasDebridKeys) {
    if (item.cachedBy && item.cachedBy.length) return true;
    // All configured services failed: fall back to the free addon cache signal.
    if (config._cacheCheckFailed) return !!item.freeCached;
    return false;
  }
  return !!item.freeCached;
}

function sortItems(items, config) {
  return sortByMode(items, {
    mode: config.sorting.mode,
    cached: (item) => isCached(item, config),
    rank: (item) => resolutionRank(extractMeta(item.searchText || item.title || '').resolution) || 0
  });
}

function cacheBadges(item, config) {
  const badges = [];

  if (config.display.showCacheIndicator) {
    for (const id of item.cachedBy || []) {
      const definition = DEBRID_SERVICES[id];
      if (definition) badges.push(`${definition.icon || ''} ${definition.badge}`.trim());
    }
    // No keys configured (or every check failed): keep the generic free-addon indicator.
    if (!badges.length && item.freeCached && (!config._hasDebridKeys || config._cacheCheckFailed)) {
      badges.push('✅');
    }
  }

  if (!badges.length && config.display.showUncachedIndicator && !isCached(item, config)) {
    badges.push('🌐 P2P');
  }

  return badges.length ? [...new Set(badges)].join(' • ') : null;
}

function buildName(item, config, meta) {
  const display = config.display;
  const parts = [];

  const badges = cacheBadges(item, config);
  if (badges) parts.push(badges);

  if (display.showResolution && meta.resolution) parts.push(`🎬 ${meta.resolution}`);
  if (display.showSourceQuality && meta.sourceQuality) parts.push(`💿 ${meta.sourceQuality}`);

  return parts.length ? parts.join(' | ') : 'DMM';
}

function buildTitle(item, config, rich, meta, playService) {
  const display = config.display;
  const lines = [];

  const details = [];
  if (display.showCodec && meta.codec) details.push(`🎞️ ${meta.codec}`);
  if (display.showHdr && rich.hdr) details.push(`✨ ${rich.hdr}`);
  if (display.showSize && item.formattedSize) details.push(`💾 ${item.formattedSize}`);
  if (display.showSeeders) details.push(`🌱 ${item.seeders}`);
  if (details.length) lines.push(details.join(' • '));

  const audio = [];
  if (display.showAudioLanguages && rich.languages.length) audio.push(`🔊 Audio: ${rich.languages.join('/')}`);
  if (display.showSubtitles && rich.subtitles.present) {
    audio.push(`💬 Subs: ${rich.subtitles.languages.length ? rich.subtitles.languages.join('/') : 'yes'}`);
  }
  if (display.showAudioFormat && rich.audio) audio.push(`🎧 ${rich.audio}`);
  if (display.showDuration && rich.duration) audio.push(`⏱️ ${rich.duration}`);
  if (audio.length) lines.push(audio.join(' • '));

  const footer = [];
  if (display.showPackInfo && rich.pack) footer.push(`📁 ${rich.pack}`);
  if (display.showFilename && (item.filename || item.title)) footer.push(`📄 ${item.filename || item.title}`);
  if (playService) {
    const definition = DEBRID_SERVICES[playService];
    footer.push(`▶️ ${definition ? definition.label : playService}`);
  }
  if (footer.length) lines.push(footer.join(' • '));

  return lines.filter(Boolean).join('\n') || item.title || 'DMM';
}

function choosePlayService(item, config) {
  const map = config._debridMap || {};
  for (const id of item.cachedBy || []) {
    const entry = map[id];
    if (entry && entry.apiKey && supportsResolve(id)) return id;
  }
  return null;
}

function makeStream(item, config, baseUrl) {
  const text = item.searchText || item.title || '';
  const meta = extractMeta(text);
  const rich = extractRichMeta(text);
  const playService = choosePlayService(item, config);

  const stream = {
    name: buildName(item, config, meta),
    title: buildTitle(item, config, rich, meta, playService),
    behaviorHints: {
      bingeGroup: `dmm|${item.infoHash}|${item.fileIdx == null ? '' : item.fileIdx}`,
      filename: item.filename || item.title,
      notWebReady: true
    }
  };

  if (playService) {
    const entry = config._debridMap[playService];
    const token = Buffer.from(JSON.stringify({ s: playService, k: entry.apiKey })).toString('base64url');
    const filename = item.filename || item.title || '';
    const filenameParam = filename ? `?filename=${encodeURIComponent(filename)}` : '';
    stream.url = `${baseUrl}/play/${token}/${item.infoHash}/${item.fileIdx == null ? 'null' : item.fileIdx}${filenameParam}`;
  } else if (item.infoHash) {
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

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeConfigureHtml(configParam, baseUrl) {
  const config = configParam ? decodeConfig(configParam) : getDefaultConfig();
  const encodedConfig = configParam || Buffer.from(JSON.stringify(config)).toString('base64url');
  const manifestUrl = `/${encodedConfig}/manifest.json`;
  const fullManifestUrl = `${baseUrl}${manifestUrl}`;
  const stremioUrl = `stremio://${fullManifestUrl.replace(/^https?:\/\//, '')}`;
  const limitValue = config.sorting.limit > 0 ? config.sorting.limit : '';

  const serviceRows = Object.values(DEBRID_SERVICES).map((service) => {
    const serviceConfig = (config.debrid.services && config.debrid.services[service.id]) || {};
    const enabled = !!serviceConfig.enabled;
    const apiKey = serviceConfig.apiKey || '';
    const placeholder = service.supportsCheck === false
      ? `${service.label} API key (auto-check unavailable)`
      : `${service.label} API key`;
    return `<div class="service-row">
        <label class="service-enable">
          <input type="checkbox" name="debrid.services.${service.id}.enabled" ${enabled ? 'checked' : ''}>
          <span class="svc-badge">${service.badge}</span>
          <span>${service.label}</span>
        </label>
        <input type="password" name="debrid.services.${service.id}.apiKey" value="${escapeHtml(apiKey)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" spellcheck="false">
      </div>`;
  }).join('\n');

  // Escape all dynamic values for safe HTML attribute interpolation
  const escFullManifestUrl = escapeHtml(fullManifestUrl);
  const escStremioUrl = escapeHtml(stremioUrl);
  const escConfigPreview = escapeHtml(JSON.stringify(config, null, 2));

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DMM Keyless - Configuration</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0d1117; color: #c9d1d9; line-height: 1.6; padding: 20px; max-width: 820px; margin: 0 auto; }
    h1 { color: #58a6ff; margin-bottom: 8px; font-size: 1.8rem; }
    .subtitle { color: #8b949e; margin-bottom: 24px; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 20px; margin-bottom: 20px; }
    h2 { color: #58a6ff; margin-bottom: 16px; font-size: 1.2rem; display: flex; align-items: center; gap: 8px; }
    .section { margin-bottom: 16px; }
    .section:last-child { margin-bottom: 0; }
    label { display: flex; align-items: center; gap: 10px; cursor: pointer; padding: 8px 0; font-size: 0.95rem; }
    label:hover { color: #fff; }
    input[type="checkbox"] { width: 18px; height: 18px; accent-color: #58a6ff; }
    input[type="text"], input[type="password"], input[type="number"], select, textarea {
      background: #0d1117; border: 1px solid #30363d; color: #c9d1d9; padding: 8px 12px; border-radius: 6px;
      font-size: 0.9rem; width: 100%; max-width: 320px;
    }
    input[type="text"]:focus, input[type="password"]:focus, input[type="number"]:focus, select:focus, textarea:focus {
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
    .warning { color: #d29922; font-size: 0.85rem; margin-top: 8px; }
    .config-preview { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 12px; font-family: monospace; font-size: 0.75rem; max-height: 220px; overflow: auto; margin-top: 12px; }
    select { appearance: none; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238b949e' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 10px center; padding-right: 36px; }
    .toggle-group { display: flex; flex-wrap: wrap; gap: 12px; }
    .toggle-group label { background: #0d1117; border: 1px solid #30363d; border-radius: 6px; padding: 8px 14px; }
    .toggle-group label:hover { border-color: #58a6ff; }
    .toggle-group input[type="checkbox"]:checked + span { color: #58a6ff; }
    .service-row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding: 8px 0; border-bottom: 1px solid #21262d; }
    .service-row:last-child { border-bottom: none; }
    .service-enable { flex: 0 0 auto; min-width: 190px; padding: 0; }
    .service-row input[type="password"] { flex: 1; min-width: 220px; max-width: none; }
    .svc-badge { display: inline-block; min-width: 42px; text-align: center; font-family: monospace; font-weight: 700; color: #3fb950; background: #0d1117; border: 1px solid #238636; border-radius: 4px; padding: 1px 6px; font-size: 0.8rem; }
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
        <code id="manifestUrl">${escFullManifestUrl}</code>
        <button class="copy-btn" data-copy-manifest="${escFullManifestUrl}">Copy</button>
      </div>
      <div class="btn-group">
        <a class="btn btn-primary" id="installLink" href="${escStremioUrl}" target="_blank">📥 Install in Stremio</a>
        <button class="btn btn-secondary" data-copy-manifest="${escFullManifestUrl}">📋 Copy Manifest URL</button>
      </div>
    </div>

  <form id="configForm">
    <div class="card">
      <h2>🎨 Display Options</h2>
      <p class="hint">Choose which information appears in stream titles.</p>
      <div class="toggle-group">
        <label><input type="checkbox" name="display.showResolution" ${config.display.showResolution ? 'checked' : ''}><span>Resolution (4K, 1080p...)</span></label>
        <label><input type="checkbox" name="display.showSourceQuality" ${config.display.showSourceQuality ? 'checked' : ''}><span>Source Quality (REMUX, BluRay...)</span></label>
        <label><input type="checkbox" name="display.showCodec" ${config.display.showCodec ? 'checked' : ''}><span>Video Codec (x265, AV1...)</span></label>
        <label><input type="checkbox" name="display.showHdr" ${config.display.showHdr ? 'checked' : ''}><span>HDR / Dolby Vision (DV, HDR10+)</span></label>
        <label><input type="checkbox" name="display.showSize" ${config.display.showSize ? 'checked' : ''}><span>File Size (GB/MB)</span></label>
        <label><input type="checkbox" name="display.showSeeders" ${config.display.showSeeders ? 'checked' : ''}><span>Seeders Count</span></label>
        <label><input type="checkbox" name="display.showFilename" ${config.display.showFilename ? 'checked' : ''}><span>Release Filename</span></label>
        <label><input type="checkbox" name="display.showAudioLanguages" ${config.display.showAudioLanguages ? 'checked' : ''}><span>Audio Languages (EN/FR/MULTI)</span></label>
        <label><input type="checkbox" name="display.showSubtitles" ${config.display.showSubtitles ? 'checked' : ''}><span>Subtitles (Subs: EN/FR)</span></label>
        <label><input type="checkbox" name="display.showAudioFormat" ${config.display.showAudioFormat ? 'checked' : ''}><span>Audio Format (DTS-HD MA, Atmos...)</span></label>
        <label><input type="checkbox" name="display.showDuration" ${config.display.showDuration ? 'checked' : ''}><span>Duration</span></label>
        <label><input type="checkbox" name="display.showPackInfo" ${config.display.showPackInfo ? 'checked' : ''}><span>Pack / Multi-file</span></label>
        <label><input type="checkbox" name="display.showCacheIndicator" ${config.display.showCacheIndicator ? 'checked' : ''}><span>Cache Badges (RD+, AD+, ✓)</span></label>
        <label><input type="checkbox" name="display.showUncachedIndicator" ${config.display.showUncachedIndicator ? 'checked' : ''}><span>Uncached Indicator (P2P)</span></label>
      </div>
    </div>

    <div class="card">
      <h2>🔀 Sorting & Limits</h2>
      <div class="row">
        <div>
          <label for="sortMode">Sort Mode</label>
          <select id="sortMode" name="sorting.mode">
            <option value="cache-resolution-size" ${config.sorting.mode === 'cache-resolution-size' ? 'selected' : ''}>Cache → Resolution → Size ↓</option>
            <option value="cache-resolution-seeders" ${config.sorting.mode === 'cache-resolution-seeders' ? 'selected' : ''}>Cache → Resolution → Seeders ↓</option>
            <option value="resolution-cache-size" ${config.sorting.mode === 'resolution-cache-size' ? 'selected' : ''}>Resolution → Cache → Size ↓</option>
            <option value="cache-resolution" ${config.sorting.mode === 'cache-resolution' ? 'selected' : ''}>Cache first, then Resolution ↓</option>
            <option value="cache-seeders" ${config.sorting.mode === 'cache-seeders' ? 'selected' : ''}>Cache first, then Seeders ↓</option>
            <option value="cache-size" ${config.sorting.mode === 'cache-size' ? 'selected' : ''}>Cache first, then Size ↓</option>
            <option value="resolution-cache" ${config.sorting.mode === 'resolution-cache' ? 'selected' : ''}>Resolution first, then Cache & Seeders</option>
            <option value="seeders" ${config.sorting.mode === 'seeders' ? 'selected' : ''}>Seeders ↓</option>
            <option value="size" ${config.sorting.mode === 'size' ? 'selected' : ''}>File Size ↓</option>
          </select>
        </div>
        <div>
          <label for="streamLimit">Max Streams</label>
          <input type="number" id="streamLimit" name="sorting.limit" min="0" max="500" step="10" value="${limitValue}" placeholder="Unlimited">
        </div>
      </div>
      <p class="hint">Leave empty for unlimited (returns every filtered result). A value of 100-200 keeps Stremio fast.</p>
    </div>

    <div class="card">
      <h2>⚡ Presets</h2>
      <p class="hint">Apply a preset, then Save & Generate New URL.</p>
      <div class="btn-group">
        <button type="button" class="btn btn-secondary" data-preset="uhd">🎬 4K / HDR</button>
        <button type="button" class="btn btn-secondary" data-preset="cache">⚡ Débrid Cache Only</button>
        <button type="button" class="btn btn-secondary" data-preset="balanced">⚖️ Équilibré</button>
      </div>
    </div>

    <div class="card">
      <h2>☁️ Debrid Services & API Keys</h2>
      <p class="hint">Add one or more API keys to verify instant availability per service. Badges show exactly where each stream is cached (⚡ RD+, ☁️ AD+, 📦 TB+...). Cached streams are played through a short-lived <code>/play</code> redirect that resolves a direct debrid URL server-side.</p>
      ${serviceRows}
      <div class="toggle-group" style="margin-top: 12px;">
        <label><input type="checkbox" name="debrid.hideUncached" ${config.debrid.hideUncached ? 'checked' : ''}><span>Hide uncached streams (cached only)</span></label>
        <label><input type="checkbox" name="debrid.prioritizeCached" ${config.debrid.prioritizeCached ? 'checked' : ''}><span>Prioritize cached in sorting</span></label>
      </div>
      <p class="hint">When unchecked, both cached and uncached (P2P) streams are returned. When checked, only confirmed cached streams are kept (falls back to the free addon signal if no key is set).</p>
      <p class="warning">⚠️ API keys are stored inside the manifest URL. Keep your addon URL private and do not share it.</p>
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
        <input type="text" id="excludeKeywords" name="filters.excludeKeywords" value="${escapeHtml(config.filters.excludeKeywords)}" placeholder="CAM, TS, 3D, SCREENER...">
        <p class="hint">Whole-word match: "TS" will not remove "DTS". Streams containing these words will be hidden.</p>
      </div>
      <div class="section">
        <label for="languageExclude">Exclude Languages (comma-separated) <em style="color:#8b949e">(legacy text match)</em></label>
        <input type="text" id="languageExclude" name="filters.languageExclude" value="${escapeHtml(config.filters.languageExclude)}" placeholder="HINDI, TAMIL, KOREAN...">
        <p class="hint">Streams with these language indicators will be filtered out. Use the dedicated audio/subtitle fields below for precise filtering.</p>
      </div>
      <div class="section">
        <h3 style="margin: 8px 0 4px; font-size: 0.95rem; color: #58a6ff;">Quick Quality Filters</h3>
        <div class="toggle-group">
          <label><input type="checkbox" name="filters.only4k" ${config.filters.only4k ? 'checked' : ''}><span>4K / 2160p only</span></label>
          <label><input type="checkbox" name="filters.only1080p" ${config.filters.only1080p ? 'checked' : ''}><span>1080p only</span></label>
          <label><input type="checkbox" name="filters.remuxOnly" ${config.filters.remuxOnly ? 'checked' : ''}><span>REMUX only</span></label>
          <label><input type="checkbox" name="filters.hdrOnly" ${config.filters.hdrOnly ? 'checked' : ''}><span>DV / HDR10 only</span></label>
          <label><input type="checkbox" name="filters.excludeCam" ${config.filters.excludeCam !== false ? 'checked' : ''}><span>Exclude CAM / TS / TC / SCREENER</span></label>
        </div>
      </div>
      <div class="section">
        <h3 style="margin: 8px 0 4px; font-size: 0.95rem; color: #58a6ff;">Audio & Subtitle Language Filters</h3>
        <div class="row">
          <div>
            <label for="audioInclude">Audio Languages to Keep</label>
            <input type="text" id="audioInclude" name="filters.audioLanguageInclude" value="${escapeHtml(config.filters.audioLanguageInclude)}" placeholder="FR, EN, MULTI">
            <p class="hint">Comma-separated. MULTI matches any multi-language stream.</p>
          </div>
          <div>
            <label for="audioExclude">Audio Languages to Exclude</label>
            <input type="text" id="audioExclude" name="filters.audioLanguageExclude" value="${escapeHtml(config.filters.audioLanguageExclude)}" placeholder="HINDI, TAMIL...">
            <p class="hint">Streams with these audio languages will be hidden.</p>
          </div>
        </div>
        <div class="row">
          <div>
            <label for="subInclude">Subtitle Languages to Keep</label>
            <input type="text" id="subInclude" name="filters.subtitleLanguageInclude" value="${escapeHtml(config.filters.subtitleLanguageInclude)}" placeholder="FR, EN, MULTI">
            <p class="hint">Comma-separated. MULTI matches multi-sub streams.</p </div>
          <div>
            <label for="subExclude">Subtitle Languages to Exclude</label>
            <input type="text" id="subExclude" name="filters.subtitleLanguageExclude" value="${escapeHtml(config.filters.subtitleLanguageExclude)}" placeholder="AR, HE...">
            <p class="hint">Streams with these subtitle languages will be hidden.</p>
          </div>
        </div>
      </div>
      <div class="row">
        <div>
          <label for="timeoutMs">Request Timeout (ms)</label>
          <input type="number" id="timeoutMs" name="filters.timeoutMs" min="3000" max="15000" step="1000" value="${config.filters.timeoutMs}">
        </div>
      </div>
      <p class="hint">Timeout per source (Torrentio, Peerflix), fetched in parallel. Keep ≤ 8000ms so Stremio does not time out.</p>
    </div>

    <div class="card">
      <h2>📤 Import / Export</h2>
      <div class="btn-group" style="margin-bottom: 12px;">
        <button type="button" class="btn btn-secondary" id="copyJsonBtn">📋 Copy JSON</button>
        <button type="button" class="btn btn-secondary" id="copyB64Btn">📋 Copy Base64</button>
      </div>
      <div class="section">
        <label for="configImport">Import JSON or Base64</label>
        <textarea id="configImport" rows="4" placeholder="Paste JSON or Base64URL config here..."></textarea>
        <div class="btn-group">
          <button type="button" class="btn btn-secondary" id="importBtn">📥 Import</button>
        </div>
      </div>
    </div>
      <button type="button" class="btn btn-primary" id="saveBtn">💾 Save & Generate New URL</button>
      <button type="button" class="btn btn-secondary" id="resetBtn">🔄 Reset to Defaults</button>
    </div>
  </form>

  <div class="card">
    <h2>📦 Current Config (JSON)</h2>
    <div class="config-preview" id="configPreview">${escConfigPreview}</div>
  </div>

  <script>
    (function() {
      'use strict';
      console.log('[DMM] configure script loaded');
      // Global error handlers for visible error reporting
      window.onerror = function(msg, url, line, col, err) {
        console.error('[DMM] Global error:', msg, 'at', url, line, col, err);
        const el = document.getElementById('configPreview');
        if (el) el.textContent = 'RUNTIME ERROR: ' + msg + ' (line ' + line + ')';
        return false;
      };
      window.addEventListener('unhandledrejection', function(e) {
        console.error('[DMM] Unhandled rejection:', e.reason);
        const el = document.getElementById('configPreview');
        if (el) el.textContent = 'UNHANDLED REJECTION: ' + (e.reason && e.reason.message ? e.reason.message : e.reason);
      });

      function getDefaultConfig() {
        return {
          display: {
            showResolution: true, showSourceQuality: true, showCodec: true, showSize: true,
            showSeeders: true, showFilename: true, showCacheIndicator: true, showUncachedIndicator: false,
            showAudioLanguages: true, showSubtitles: true, showHdr: true, showAudioFormat: true,
            showDuration: true, showPackInfo: true
          },
          sorting: { mode: 'cache-seeders', limit: 0 },
          debrid: {
            hideUncached: false, prioritizeCached: true,
            services: {
              realdebrid: { enabled: true, apiKey: '' },
              alldebrid: { enabled: false, apiKey: '' },
              torbox: { enabled: false, apiKey: '' },
              premiumize: { enabled: false, apiKey: '' },
              debridlink: { enabled: false, apiKey: '' },
              offcloud: { enabled: false, apiKey: '' },
              highway: { enabled: false, apiKey: '' }
            }
          },
          filters: {
            minResolution: '', maxResolution: '', excludeKeywords: '3D', languageExclude: '',
            audioLanguageInclude: '', audioLanguageExclude: '',
            subtitleLanguageInclude: '', subtitleLanguageExclude: '',
            only4k: false, only1080p: false, remuxOnly: false, hdrOnly: false,
            excludeCam: true, timeoutMs: 7000
          }
        };
      }

      const PRESETS = {
        uhd: {
          'sorting.mode': 'cache-resolution-size',
          'filters.only4k': true,
          'filters.hdrOnly': true,
          'debrid.hideUncached': false
        },
        cache: {
          'sorting.mode': 'cache-resolution-size',
          'debrid.hideUncached': true
        },
        balanced: {
          'sorting.mode': 'cache-seeders',
          'debrid.hideUncached': false,
          'filters.only4k': false,
          'filters.hdrOnly': false,
          'filters.remuxOnly': false,
          'filters.excludeCam': true
        }
      };

      function setNested(obj, path, value) {
        const keys = path.split('.');
        let current = obj;
        for (let i = 0; i < keys.length - 1; i++) {
          if (!current[keys[i]] || typeof current[keys[i]] !== 'object') current[keys[i]] = {};
          current = current[keys[i]];
        }
        current[keys[keys.length - 1]] = value;
      }

      function collectConfig() {
        const form = document.getElementById('configForm');
        const config = getDefaultConfig();
        for (const el of form.querySelectorAll('[name]')) {
          let value;
          if (el.type === 'checkbox') value = el.checked;
          else if (el.type === 'number') value = el.value === '' ? null : Number(el.value);
          else value = el.value.trim();
          setNested(config, el.name, value);
        }
        if (config.sorting.limit == null || Number.isNaN(config.sorting.limit) || config.sorting.limit <= 0) config.sorting.limit = 0;
        if (config.filters.timeoutMs == null || Number.isNaN(config.filters.timeoutMs) || config.filters.timeoutMs <= 0) config.filters.timeoutMs = 7000;
        return config;
      }

      function encodeConfig(config) {
        const json = JSON.stringify(config);
        const b64 = btoa(unescape(encodeURIComponent(json)));
        return b64.replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
      }

      function decodeImport(text) {
        const trimmed = text.trim();
        if (!trimmed) return null;
        if (trimmed.startsWith('{')) {
          try { return JSON.parse(trimmed); } catch { return null; }
        }
        try {
          let b64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
          while (b64.length % 4) b64 += '=';
          const json = decodeURIComponent(escape(atob(b64)));
          return JSON.parse(json);
        } catch { return null; }
      }

      function setField(name, value) {
        const form = document.getElementById('configForm');
        const el = form.elements.namedItem(name);
        if (!el) return;
        if (el.type === 'checkbox') el.checked = !!value;
        else el.value = value == null ? '' : value;
      }

      function applyPreset(name) {
        try {
          const preset = PRESETS[name]; if (!preset) return;
          for (const [k, v] of Object.entries(preset)) setField(k, v);
          const config = collectConfig();
          document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
          showToast('Preset applied: ' + name + '. Click Save to apply.');
        } catch (e) {
          console.error('applyPreset error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR applyPreset: ' + e.message;
          showToast('Error applying preset: ' + e.message);
        }
      }

      function importConfig() {
        try {
          const text = document.getElementById('configImport').value;
          const config = decodeImport(text);
          if (!config) { showToast('Invalid config (JSON or Base64 expected).'); return; }
          populateForm(config);
          document.getElementById('configPreview').textContent = JSON.stringify(collectConfig(), null, 2);
          showToast('Config imported. Click Save to apply.');
        } catch (e) {
          console.error('importConfig error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR importConfig: ' + e.message;
          showToast('Error importing config: ' + e.message);
        }
      }

      function copyConfigJson(btn) {
        try {
          const text = JSON.stringify(collectConfig(), null, 2);
          copyToClipboard(text, btn, '📋 Copy JSON');
        } catch (e) {
          console.error('copyConfigJson error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR copyConfigJson: ' + e.message;
          showToast('Error copying JSON: ' + e.message);
        }
      }

      function copyConfigBase64(btn) {
        try {
          const text = encodeConfig(collectConfig());
          copyToClipboard(text, btn, '📋 Copy Base64');
        } catch (e) {
          console.error('copyConfigBase64 error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR copyConfigBase64: ' + e.message;
          showToast('Error copying Base64: ' + e.message);
        }
      }

      function copyToClipboard(text, btn, originalText) {
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(text).then(() => markCopied(btn, originalText))
            .catch(() => fallbackCopy(text, btn, originalText));
        } else {
          fallbackCopy(text, btn, originalText);
        }
      }

      function fallbackCopy(text, btn, originalText) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        try {
          document.execCommand('copy');
          markCopied(btn, originalText);
        } catch {
          showToast('Copy failed: browser blocked clipboard access');
          btn.textContent = 'Failed';
          setTimeout(() => { btn.textContent = originalText; }, 2000);
        }
        document.body.removeChild(textarea);
      }

      function markCopied(btn, originalText) {
        btn.dataset.original = originalText;
        btn.textContent = 'Copied ✓';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = btn.dataset.original || originalText; btn.classList.remove('copied'); }, 2000);
      }

      function saveConfig() {
        try {
          const config = collectConfig();
          document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
          const encoded = encodeConfig(config);
          const origin = window.location.origin;
          const newManifestUrl = origin + '/' + encoded + '/manifest.json';
          const newConfigureUrl = origin + '/' + encoded + '/configure';
          document.getElementById('manifestUrl').textContent = newManifestUrl;
          document.getElementById('installLink').href = 'stremio://' + newManifestUrl.replace(new RegExp('^https?://'), '');
          history.replaceState(null, '', newConfigureUrl);
          showToast('Configuration saved! URL updated.');
        } catch (e) {
          console.error('saveConfig error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR saveConfig: ' + e.message;
          showToast('Error saving config: ' + e.message);
        }
      }

      function resetToDefaults() {
        try {
          const config = getDefaultConfig();
          populateForm(config);
          document.getElementById('configPreview').textContent = JSON.stringify(config, null, 2);
          showToast('Reset to defaults. Click Save to apply.');
        } catch (e) {
          console.error('resetToDefaults error:', e);
          const el = document.getElementById('configPreview');
          if (el) el.textContent = 'ERROR resetToDefaults: ' + e.message;
          showToast('Error resetting: ' + e.message);
        }
      }

      function populateForm(config) {
        const form = document.getElementById('configForm');
        const walk = (obj, prefix) => {
          for (const [key, value] of Object.entries(obj)) {
            const path = prefix ? prefix + '.' + key : key;
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              walk(value, path);
            } else {
              const el = form.elements.namedItem(path);
              if (!el) continue;
              if (el.type === 'checkbox') el.checked = !!value;
              else el.value = value == null ? '' : value;
            }
          }
        };
        walk(config, '');
      }

      function showToast(msg) {
        console.log('[DMM] toast:', msg);
        const toast = document.createElement('div');
        toast.textContent = msg;
        toast.style.cssText = 'position:fixed;bottom:20px;right:20px;background:#238636;color:#fff;padding:12px 20px;border-radius:6px;z-index:9999;animation:slideIn 0.3s';
        document.body.appendChild(toast);
        setTimeout(() => { toast.style.animation = 'slideOut 0.3s'; setTimeout(() => toast.remove(), 300); }, 3000);
      }

      // Attach event listeners immediately (script runs at end of body, DOMContentLoaded already fired)
      (function attach() {
        console.log('[DMM] attach() running');
        // Preset buttons
        const presetBtns = document.querySelectorAll('[data-preset]');
        console.log('[DMM] Found preset buttons:', presetBtns.length);
        presetBtns.forEach(btn => {
          btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
        });
        // Import/Export buttons
        const copyJsonBtn = document.getElementById('copyJsonBtn');
        const copyB64Btn = document.getElementById('copyB64Btn');
        const importBtn = document.getElementById('importBtn');
        if (!copyJsonBtn) console.error('[DMM] copyJsonBtn not found');
        else copyJsonBtn.addEventListener('click', () => copyConfigJson(copyJsonBtn));
        if (!copyB64Btn) console.error('[DMM] copyB64Btn not found');
        else copyB64Btn.addEventListener('click', () => copyConfigBase64(copyB64Btn));
        if (!importBtn) console.error('[DMM] importBtn not found');
        else importBtn.addEventListener('click', importConfig);
        // Save/Reset buttons
        const saveBtn = document.getElementById('saveBtn');
        const resetBtn = document.getElementById('resetBtn');
        if (!saveBtn) console.error('[DMM] saveBtn not found');
        else saveBtn.addEventListener('click', saveConfig);
        if (!resetBtn) console.error('[DMM] resetBtn not found');
        else resetBtn.addEventListener('click', resetToDefaults);
        // Copy Manifest URL buttons
        const copyManifestBtns = document.querySelectorAll('[data-copy-manifest]');
        console.log('[DMM] Found copy manifest buttons:', copyManifestBtns.length);
        copyManifestBtns.forEach(btn => {
          btn.addEventListener('click', () => copyToClipboard(btn.dataset.copyManifest, btn, 'Copy'));
        });
        console.log('[DMM] attach() complete');
      // Visible indicator that script loaded
      const indicator = document.createElement('div');
      indicator.textContent = '✓ Config script loaded';
      indicator.style.cssText = 'position:fixed;top:10px;right:10px;background:#238636;color:#fff;padding:8px 12px;border-radius:4px;font-size:12px;z-index:9999;';
      document.body.appendChild(indicator);
      setTimeout(() => indicator.remove(), 5000);
      })();

      // Make functions globally accessible for any remaining onclick handlers
      window.applyPreset = applyPreset;
      window.importConfig = importConfig;
      window.copyConfigJson = copyConfigJson;
      window.copyConfigBase64 = copyConfigBase64;
      window.saveConfig = saveConfig;
      window.resetToDefaults = resetToDefaults;

      const style = document.createElement('style');
      style.textContent = '@keyframes slideIn{from{transform:translateX(100%);opacity:0}to{transform:translateX(0);opacity:1}}@keyframes slideOut{from{transform:translateX(0);opacity:1}to{transform:translateX(100%);opacity:0}} .copied{background:#238636!important;border-color:#238636!important;color:#fff!important}';
      document.head.appendChild(style);
    })();
  </script>
</body>
</html>`;
};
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

app.get('/play/:token/:hash/:fileIdx', async (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  });

  const { token, hash, fileIdx } = req.params;

  let payload;
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf-8');
    payload = JSON.parse(decoded);
  } catch (e) {
    console.error('[play] Token decode error:', e.message);
    return res.status(400).send('Invalid playback token');
  }

  const serviceId = payload && payload.s;
  const apiKey = payload && payload.k;
  console.log('[play] Parsed token:', { serviceId, apiKey: apiKey ? 'SET' : 'NOT SET' });
  const definition = DEBRID_SERVICES[serviceId];
  console.log('[play] DEBRID_SERVICES keys:', Object.keys(DEBRID_SERVICES), 'serviceId:', serviceId, 'definition:', definition ? 'FOUND' : 'NOT FOUND', 'supportsResolve:', supportsResolve(serviceId));
  if (!definition || !supportsResolve(serviceId) || !apiKey) {
    return res.status(400).send('Unsupported debrid service');
  }
  if (!/^[0-9a-f]{40}$/i.test(hash)) {
    return res.status(400).send('Invalid infoHash');
  }

  const parsedIdx = fileIdx === 'null' || fileIdx === '' ? null : Number.parseInt(fileIdx, 10);
  const timeoutMs = Math.min(Math.max(Number(process.env.RESOLVE_TIMEOUT_MS) || 15000, 5000), 30000);

  console.log(`[play] Resolving ${serviceId}/${hash}/${fileIdx} (filename: ${req.query.filename || 'none'})`);
  try {
    const url = await resolveDebridStream({
      serviceId,
      apiKey,
      infoHash: hash,
      fileIdx: Number.isInteger(parsedIdx) ? parsedIdx : null,
      filename: typeof req.query.filename === 'string' ? req.query.filename : '',
      timeoutMs
    });
    console.log(`[play] Resolved ${serviceId}/${hash} -> ${url}`);
    res.redirect(302, url);
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    console.error(`[play] ${serviceId}/${hash}/${fileIdx}: ${message}`);
    // Provide specific error for 451 and rate limits
    let status = 502;
    let responseMsg = `Could not resolve this stream via ${definition.label}: ${message}`;
    if (message.includes('451') || message.includes('unavailable for legal reasons')) {
      status = 451;
      responseMsg = `Stream unavailable for legal reasons (451) - content blocked by ${definition.label}`;
    } else if (message.includes('429') || /rate limit/i.test(message)) {
      status = 429;
      responseMsg = `${definition.label} is rate limiting this server (429). Try again in a moment or use P2P playback.`;
      res.set('Retry-After', '30');
    }
    res.status(status).send(responseMsg);
  }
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
    const baseUrl = getBaseUrl(req);
    const enabledServices = getEnabledDebridServices(config);
    const checkableServices = enabledServices.filter(
      (service) => service.service.supportsCheck !== false && typeof service.service.check === 'function'
    );
    config._hasDebridKeys = checkableServices.length > 0;
    config._configuredServiceIds = enabledServices.map((service) => service.id);
    config._debridMap = Object.fromEntries(
      enabledServices.map((service) => [service.id, { apiKey: service.apiKey, service: service.service }])
    );
    const limit = resolveLimit(config.sorting.limit);

    console.log(`[stream] ${label} ${type}/${id} timeout=${timeoutMs}ms sort=${config.sorting.mode} limit=${limit == null ? 'unlimited' : limit} hideUncached=${config.debrid.hideUncached} keys=[${checkableServices.map((service) => service.id).join(',')}]`);

    const requests = ADDONS.flatMap((addon) =>
      buildStreamRequests(addon, imdbId, type, season, episode)
    );

    const settled = await Promise.allSettled(
      requests.map(async (request) => {
        const { addon, url, configured } = request;
        const body = await fetchJsonWithTimeout(url, addon.name, timeoutMs);
        const { items, stats } = parseStreamsDetailed(body, { id: 'dmm', name: 'DMM' }, imdbId, true, false, null);
        return { name: addon.name, configured, items, stats };
      })
    );

    const perSource = [];
    let all = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        const { name, configured, items, stats } = result.value;
        const skips = [];
        if (stats.invalidTitle) skips.push(`title:${stats.invalidTitle}`);
        if (stats.invalidHash) skips.push(`hash:${stats.invalidHash}`);
        if (stats.seasonMismatch) skips.push(`season:${stats.seasonMismatch}`);
        if (stats.parseError) skips.push(`parse:${stats.parseError}`);
        const tag = configured ? 'rd' : 'all';
        perSource.push(`${name}[${tag}]=${stats.total}${skips.length ? `(${skips.join(',')})` : ''}`);
        all = all.concat(items);
      } else {
        perSource.push(`failed(${result.reason && result.reason.message ? result.reason.message : result.reason})`);
      }
    }

    const merged = mergeItems(all);

    // Debrid cache verification (only when API keys are configured)
    let cacheMap = new Map();
    let checkedServices = [];
    if (checkableServices.length) {
      // Check the hashes the free addons already flagged as cached first, so a
      // truncated cache check never loses the confirmed cached streams.
      const flagged = merged.filter((item) => item.freeCached).map((item) => item.infoHash);
      const others = merged.map((item) => item.infoHash);
      const uniqueHashes = [...new Set([...flagged, ...others].filter(Boolean))].slice(0, 400);
      const budget = Math.max(1500, Math.min(timeoutMs - 500, 4500));
      console.log(`[stream] cache-check: checking ${uniqueHashes.length} unique hashes (${new Set(flagged).size} pre-flagged) against ${checkableServices.map(s => s.id).join(', ')}`);
      const cacheResult = await checkCacheForHashes(uniqueHashes, checkableServices, budget);
      cacheMap = cacheResult.map;
      checkedServices = cacheResult.checkedServices || [];
      console.log(`[stream] cache-check result: cached hashes=${cacheMap.size}, services=${checkedServices.map(s => s.id + ':' + s.cached + (s.error ? ' err=' + s.error : '')).join(', ')}`);
    }

    const cacheCheckFailed = checkableServices.length > 0
      && checkedServices.length > 0
      && checkedServices.every((service) => service.error);
    const failedServiceIds = new Set(
      checkedServices.filter((service) => service.error).map((service) => service.id)
    );
    config._cacheCheckFailed = cacheCheckFailed;

    for (const item of merged) {
      const services = cacheMap.get(item.infoHash);
      item.cachedBy = services ? [...services] : [];
      // Per-service fallback: when a check is unavailable, trust the free addon
      // signal for that exact service so playback resolution can still be tried.
      if (item.freeCached && item.freeCachedService && config._debridMap[item.freeCachedService]) {
        const id = item.freeCachedService;
        if (!item.cachedBy.includes(id) && (cacheCheckFailed || failedServiceIds.has(id))) {
          item.cachedBy.push(id);
        }
      }
    }

    const filter = createFilter(config, {
      isCached: (item) => isCached(item, config),
      meta: (item) => extractMeta(item.searchText || item.title || ''),
      rich: (item) => extractRichMeta(item.searchText || item.title || ''),
      rank: (item) => resolutionRank(extractMeta(item.searchText || item.title || '').resolution)
    });

    const cachedCount = merged.filter((item) => isCached(item, config)).length;
    const subtitleCount = merged.filter(
      (item) => extractRichMeta(item.searchText || item.title || '').subtitles.present
    ).length;
    const filterStats = {};
    let filtered = [];
    for (const item of merged) {
      const reason = filter(item);
      if (reason) filterStats[reason] = (filterStats[reason] || 0) + 1;
      else filtered.push(item);
    }
    filtered = sortItems(filtered, config);
    const filteredCount = filtered.length;
    const limitDropped = limit != null ? Math.max(0, filteredCount - limit) : 0;
    if (limit != null) filtered = filtered.slice(0, limit);

    const streams = filtered.map((item) => makeStream(item, config, baseUrl));

    const cacheSummary = checkedServices
      .map((service) => (service.error ? `${service.id}:err(${service.error})` : `${service.id}:${service.cached}`))
      .join(',');

    const filterSummary = Object.entries(filterStats)
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => `${reason}:${count}`)
      .join(',') || 'none';

    console.log(
      `[stream] diag ${label} ${type}/${id} sort=${config.sorting.mode} limit=${limit == null ? 'unlimited' : limit} `
      + `raw[${perSource.join(', ')}] total=${all.length} merged=${merged.length} duplicates=${all.length - merged.length} `
      + `cached=${cachedCount}/${merged.length} cache[${cacheSummary}] subs=${subtitleCount} `
      + `filter{${filterSummary}} kept=${filteredCount} truncated=${limitDropped} returned=${streams.length} in ${Date.now() - startedAt}ms`
    );

    res.json({ streams });
  } catch (err) {
    console.error(`[stream] error after ${Date.now() - startedAt}ms:`, err);
    res.json({ streams: [] });
  }
}

app.get('/stream/:type/:id.json', (req, res) => {
  const configParam = req.query.config || null;
  const config = configParam ? decodeConfig(configParam) : getDefaultConfig();
  handleStreamRequest(req, res, config, configParam);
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
