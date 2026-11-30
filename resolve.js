import fetch from 'node-fetch';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { createHash } from 'crypto';

// Mask API keys in logs - show only last 4 chars
function maskApiKey(key) {
  if (!key) return 'undefined';
  const s = String(key);
  return s.length > 4 ? '****' + s.slice(-4) : '****';
}

const RESOLVE_TTL = 45 * 60 * 1000;
const NEG_TTL = 20 * 1000;
const MEM_LIMIT = 5000;

const resolveCache = new Map();

function fresh(entry) {
  return entry && Date.now() - entry.ts < entry.ttl;
}

function prune(map) {
  if (map.size < MEM_LIMIT) return;
  const now = Date.now();
  for (const [key, entry] of map) {
    if (now - entry.ts >= entry.ttl) map.delete(key);
  }
}

function cacheGet(map, key) {
  const entry = map.get(key);
  if (fresh(entry)) return entry.value;
  if (entry) map.delete(key);
  return undefined;
}

function cacheSet(map, key, value, ttl) {
  map.set(key, { value, ts: Date.now(), ttl });
  prune(map);
}

function keyHash(apiKey) {
  return createHash('sha256').update(String(apiKey)).digest('hex').slice(0, 16);
}

function magnetFor(hash, name) {
  const dn = name ? `&dn=${encodeURIComponent(name)}` : '';
  return `magnet:?xt=urn:btih:${hash}${dn}`;
}

function isHash(value) {
  return /^[0-9a-f]{40}$/i.test(String(value || ''));
}

let proxyAgent;
let proxyChecked = false;

function getProxyAgent() {
  if (proxyChecked) return proxyAgent;
  proxyChecked = true;
  const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY;
  if (!proxyUrl) return undefined;
  try {
    proxyAgent = new HttpsProxyAgent(proxyUrl);
    console.log('[resolve] Using proxy from environment');
  } catch (err) {
    console.error(`[resolve] Invalid proxy URL: ${err && err.message ? err.message : err}`);
    proxyAgent = undefined;
  }
  return proxyAgent;
}

function errorMessage(err) {
  return err && err.message ? err.message : String(err);
}

function isRateLimited(err) {
  return /429|rate limit|too many requests/i.test(errorMessage(err));
}

function isTransient(err) {
  return /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|network/i
    .test(errorMessage(err));
}

async function fetchJson(url, options, timeoutMs, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  const agent = getProxyAgent();
  try {
    const res = await fetch(url, {
      ...options,
      ...(agent ? { agent } : {}),
      signal: controller.signal
    });

    if (res.status === 451) {
      const body = await res.text().catch(() => '');
      console.error(`[${label}] HTTP 451 - URL: ${url} | Body: ${body.substring(0, 300)}`);
      throw new Error(`${label} unavailable for legal reasons (451)`);
    }
    if (res.status === 401 || res.status === 403) throw new Error(`${label} rejected (${res.status})`);
    if (res.status === 404) throw new Error(`${label} not found (404)`);
    if (res.status === 429) {
      const retryAfter = res.headers.get('retry-after');
      const suffix = retryAfter ? ` (retry-after ${retryAfter})` : '';
      throw new Error(`${label} rate limited (429)${suffix}`);
    }
    if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);

    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${label} returned invalid JSON`);
    }
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`${label} timeout (${timeoutMs}ms)`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function pollUntil(fn, { timeoutMs, intervalMs = 1500, label }) {
  const deadline = Date.now() + Math.max(1500, timeoutMs);
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      // Only retry transient failures. Legal blocks (451), auth errors and
      // explicit provider errors must fail fast so /play answers immediately.
      if (!isTransient(err)) throw err;
      lastError = err;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, remaining)));
  }
  throw lastError || new Error(`${label} timed out`);
}

function largestFileIndex(files) {
  let best = 0;
  let bestSize = -1;
  (files || []).forEach((file, index) => {
    const size = Number(file && (file.size || file.bytes)) || 0;
    const name = String((file && (file.name || file.path)) || '');
    const video = /\.(mkv|mp4|avi|mov|m4v|webm|ts|m2ts)$/i.test(name) || !name;
    if (video && size > bestSize) {
      best = index;
      bestSize = size;
    }
  });
  return best;
}

/* ------------------------------------------------------------------ *
 * Real-Debrid
 * ------------------------------------------------------------------ */

async function resolveRealDebrid({ apiKey, infoHash, fileIdx, filename, timeoutMs }) {
  const base = 'https://api.real-debrid.com/rest/1.0';
  const auth = { Authorization: `Bearer ${apiKey}` };
  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const magnet = magnetFor(infoHash, filename);
  console.log(`[RD] Resolving ${infoHash} with fileIdx=${fileIdx}, filename=${filename || 'none'}`);

  const list = await fetchJson(`${base}/torrents?limit=100`, { headers: auth }, timeoutMs, 'Real-Debrid list');
  console.log('[RD] Torrent list fetched, count:', Array.isArray(list) ? list.length : 0);
  const existing = Array.isArray(list)
    ? list.find((torrent) => String(torrent.hash || '').toLowerCase() === infoHash)
    : null;
  if (existing) console.log('[RD] Found existing torrent:', existing.id, existing.hash);

  let torrentId = existing ? existing.id : null;
  if (!torrentId) {
    try {
      const added = await fetchJson(`${base}/torrents/addMagnet`, {
        method: 'POST',
        headers: { ...auth, ...form },
        body: new URLSearchParams({ magnet }).toString()
      }, timeoutMs, 'Real-Debrid add');
      torrentId = added && added.id;
    } catch (err) {
      // The torrent may already be in the account but outside the first page.
      const msg = err && err.message ? err.message : String(err);
      if (!/already|exist|duplicate|400/i.test(msg)) {
        // Check for 451 (unavailable for legal reasons) - provide more context
        if (msg.includes('451')) {
          console.error('[RD] HTTP 451 on addMagnet: Content unavailable for legal reasons (blocked/geo-restricted)');
          throw new Error('Real-Debrid: content unavailable for legal reasons (451) - likely geo-blocked or DMCA');
        }
        throw err;
      }
      const retryList = await fetchJson(`${base}/torrents?limit=100`, { headers: auth }, timeoutMs, 'Real-Debrid list');
      const found = Array.isArray(retryList)
        ? retryList.find((torrent) => String(torrent.hash || '').toLowerCase() === infoHash)
        : null;
      torrentId = found && found.id;
      if (!torrentId) throw err;
    }
  }
  if (!torrentId) throw new Error('Real-Debrid: no torrent id');

  let info = await fetchJson(`${base}/torrents/info/${torrentId}`, { headers: auth }, timeoutMs, 'Real-Debrid info');
  console.log('[RD] Torrent info status:', info?.status, 'files:', info?.files?.length || 0);
  if (info && info.status === 'waiting_files_selection') {
    const files = info.files || [];
    console.log('[RD] Files available:', files.map(f => ({ id: f.id, path: f.path, size: f.bytes, selected: f.selected })));
    const selected = fileIdx != null && files[fileIdx] ? files[fileIdx] : files[largestFileIndex(files)];
    console.log('[RD] Selected file:', selected ? { id: selected.id, path: selected.path, size: selected.bytes } : 'none');
    if (selected && selected.id != null) {
      await fetchJson(`${base}/torrents/selectFiles/${torrentId}`, {
        method: 'POST',
        headers: { ...auth, ...form },
        body: new URLSearchParams({ files: String(selected.id) }).toString()
      }, timeoutMs, 'Real-Debrid select');
    }
  }

  info = await pollUntil(async () => {
    const current = await fetchJson(`${base}/torrents/info/${torrentId}`, { headers: auth }, timeoutMs, 'Real-Debrid info');
    if (!current) return null;
    if (current.status === 'error' || current.status === 'magnet_error' || current.status === 'virus' || current.status === 'dead') {
      const msg = `Real-Debrid: torrent ${current.status}`;
      // Check if this is a 451-related issue
      if (current.status === 'error' && (current.error_code === 451 || (current.error && current.error.includes('451')))) {
        throw new Error('Real-Debrid: content unavailable for legal reasons (451) - likely geo-blocked or DMCA');
      }
      throw new Error(msg);
    }
    if (current.status === 'waiting_files_selection') {
      const files = current.files || [];
      const selected = fileIdx != null && files[fileIdx] ? files[fileIdx] : files[largestFileIndex(files)];
      if (selected && selected.id != null) {
        await fetchJson(`${base}/torrents/selectFiles/${torrentId}`, {
          method: 'POST',
          headers: { ...auth, ...form },
          body: new URLSearchParams({ files: String(selected.id) }).toString()
        }, timeoutMs, 'Real-Debrid select');
      }
      return null;
    }
    if (current.status === 'downloaded' && Array.isArray(current.links) && current.links.length) return current;
    return null;
  }, { timeoutMs, label: 'Real-Debrid download' });

  const link = info.links[fileIdx != null && info.links[fileIdx] ? fileIdx : 0] || info.links[0];
  console.log('[RD] Available links:', info.links);
  console.log('[RD] Selected link index:', fileIdx != null && info.links[fileIdx] ? fileIdx : 0, 'link:', link);
  if (!link) throw new Error('Real-Debrid: no link');

  const unlocked = await fetchJson(`${base}/unrestrict/link`, {
    method: 'POST',
    headers: { ...auth, ...form },
    body: new URLSearchParams({ link }).toString()
  }, timeoutMs, 'Real-Debrid unlock');
  console.log('[RD] Unrestrict response:', unlocked);
  if (!unlocked || !unlocked.download) throw new Error('Real-Debrid: no download URL');
  return unlocked.download;
}

/* ------------------------------------------------------------------ *
 * AllDebrid
 * ------------------------------------------------------------------ */

function allDebridMagnet(data) {
  if (!data) return null;
  if (Array.isArray(data.magnets)) return data.magnets[0] || null;
  if (data.magnet) return data.magnet;
  if (data.magnets && typeof data.magnets === 'object') {
    const values = Object.values(data.magnets);
    return values[0] || null;
  }
  return null;
}

async function resolveAllDebrid({ apiKey, infoHash, fileIdx, filename, timeoutMs }) {
  const base = 'https://api.alldebrid.com/v4';
  const agent = 'stremio-dmm-keyless';
  const magnet = magnetFor(infoHash, filename);

  const uploaded = await fetchJson(`${base}/magnet/upload?agent=${agent}&apikey=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ 'magnets[]': magnet }).toString()
  }, timeoutMs, 'AllDebrid upload');
  if (uploaded && uploaded.status && uploaded.status !== 'success') {
    throw new Error(`AllDebrid upload: ${(uploaded.error && (uploaded.error.message || uploaded.error.code)) || 'error'}`);
  }
  const magnetInfo = allDebridMagnet(uploaded.data);
  const magnetId = magnetInfo && magnetInfo.id;
  if (!magnetId) throw new Error('AllDebrid: no magnet id');

  const ready = await pollUntil(async () => {
    const status = await fetchJson(
      `${base}/magnet/status?id=${encodeURIComponent(magnetId)}&agent=${agent}&apikey=${encodeURIComponent(apiKey)}`,
      {},
      timeoutMs,
      'AllDebrid status'
    );
    if (status && status.status && status.status !== 'success') {
      throw new Error(`AllDebrid status: ${(status.error && (status.error.message || status.error.code)) || 'error'}`);
    }
    const current = allDebridMagnet(status.data);
    if (!current) return null;
    const code = Number(current.statusCode);
    if (code === 4 || current.ready === true || current.status === 'Ready') return current;
    if (current.status === 'Error' || code >= 5) throw new Error(`AllDebrid: magnet ${current.status || code}`);
    return null;
  }, { timeoutMs, label: 'AllDebrid download' });

  const links = Array.isArray(ready.links) ? ready.links : [];
  if (!links.length) throw new Error('AllDebrid: no links');
  const chosen = links[fileIdx != null && links[fileIdx] ? fileIdx : largestFileIndex(links.map((link) => ({ size: link.size, name: link.filename })))] || links[0];
  const linkUrl = chosen.link || chosen.url;
  if (!linkUrl) throw new Error('AllDebrid: no link URL');

  const unlocked = await fetchJson(
    `${base}/link/unlock?agent=${agent}&apikey=${encodeURIComponent(apiKey)}&link=${encodeURIComponent(linkUrl)}`,
    {},
    timeoutMs,
    'AllDebrid unlock'
  );
  if (unlocked && unlocked.status && unlocked.status !== 'success') {
    throw new Error(`AllDebrid unlock: ${(unlocked.error && (unlocked.error.message || unlocked.error.code)) || 'error'}`);
  }
  const finalUrl = unlocked && unlocked.data && unlocked.data.link;
  if (!finalUrl) throw new Error('AllDebrid: no download URL');
  return finalUrl;
}

/* ------------------------------------------------------------------ *
 * TorBox
 * ------------------------------------------------------------------ */

function torboxTorrent(data) {
  if (!data) return null;
  if (Array.isArray(data)) return data[0] || null;
  if (data.torrent) return data.torrent;
  return data;
}

async function resolveTorBox({ apiKey, infoHash, fileIdx, filename, timeoutMs }) {
  const base = 'https://api.torbox.app/v1/api';
  const auth = { Authorization: `Bearer ${apiKey}` };
  const magnet = magnetFor(infoHash, filename);

  let torrentId = null;
  try {
    const created = await fetchJson(`${base}/torrents/createtorrent`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ magnet, seed: '1' }).toString()
    }, timeoutMs, 'TorBox create');
    if (created && created.success === false) throw new Error(created.detail || created.error || 'create failed');
    const info = torboxTorrent(created && created.data);
    torrentId = info && (info.torrent_id || info.id);
  } catch (err) {
    if (!/already|exist|duplicate/i.test(err.message || '')) throw err;
  }

  if (!torrentId) {
    const list = await fetchJson(`${base}/torrents/mylist?bypass_cache=true`, { headers: auth }, timeoutMs, 'TorBox list');
    if (list && list.success === false) throw new Error(list.detail || list.error || 'list failed');
    const items = Array.isArray(list && list.data) ? list.data : [];
    const existing = items.find((torrent) => String(torrent.hash || '').toLowerCase() === infoHash);
    torrentId = existing && existing.id;
  }
  if (!torrentId) throw new Error('TorBox: no torrent id');

  const ready = await pollUntil(async () => {
    const json = await fetchJson(`${base}/torrents/mylist?id=${encodeURIComponent(torrentId)}&bypass_cache=true`, { headers: auth }, timeoutMs, 'TorBox info');
    if (json && json.success === false) throw new Error(json.detail || json.error || 'info failed');
    const torrent = torboxTorrent(json && json.data);
    if (!torrent) return null;
    const state = String(torrent.download_state || '').toLowerCase();
    if (torrent.download_present === true || state === 'cached' || state === 'completed' || state === 'uploading') return torrent;
    if (state === 'error' || state === 'failed') throw new Error('TorBox: torrent error');
    return null;
  }, { timeoutMs, label: 'TorBox download' });

  const files = Array.isArray(ready.files) ? ready.files : [];
  const chosen = files[fileIdx != null && files[fileIdx] ? fileIdx : largestFileIndex(files)] || files[0];
  const fileId = chosen && (chosen.id != null ? chosen.id : chosen.file_id);
  if (fileId == null) throw new Error('TorBox: no file id');

  const link = await fetchJson(
    `${base}/torrents/requestdl?token=${encodeURIComponent(apiKey)}&torrent_id=${encodeURIComponent(torrentId)}&file_id=${encodeURIComponent(fileId)}&zip_link=false`,
    { headers: auth },
    timeoutMs,
    'TorBox download'
  );
  if (link && link.success === false) throw new Error(link.detail || link.error || 'download failed');
  const url = typeof (link && link.data) === 'string' ? link.data : (link && link.data && link.data.link);
  if (!url) throw new Error('TorBox: no download URL');
  return url;
}

/* ------------------------------------------------------------------ *
 * Premiumize
 * ------------------------------------------------------------------ */

async function resolvePremiumize({ apiKey, infoHash, fileIdx, filename, timeoutMs }) {
  const magnet = magnetFor(infoHash, filename);
  const json = await fetchJson(
    `https://www.premiumize.me/api/transfer/directdl?apikey=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ src: magnet }).toString()
    },
    timeoutMs,
    'Premiumize'
  );
  if (json && json.status && json.status !== 'success') throw new Error(`Premiumize: ${json.message || 'error'}`);
  const content = Array.isArray(json && json.content) ? json.content : [];
  if (!content.length) throw new Error('Premiumize: no content');
  const chosen = content[fileIdx != null && content[fileIdx] ? fileIdx : largestFileIndex(content.map((entry) => ({ size: entry.size, name: entry.path })))] || content[0];
  if (!chosen || !chosen.link) throw new Error('Premiumize: no link');
  return chosen.link;
}

/* ------------------------------------------------------------------ *
 * Debrid-Link
 * ------------------------------------------------------------------ */

async function resolveDebridLink({ apiKey, infoHash, fileIdx, filename, timeoutMs }) {
  const base = 'https://debrid-link.com/api/v2';
  const auth = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  const magnet = magnetFor(infoHash, filename);

  const added = await fetchJson(`${base}/seedbox/add`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ url: magnet, wait: false })
  }, timeoutMs, 'Debrid-Link add');
  if (added && added.success === false) throw new Error(`Debrid-Link add: ${added.error || 'error'}`);
  const id = added && added.value && added.value.id;
  if (!id) throw new Error('Debrid-Link: no id');

  const ready = await pollUntil(async () => {
    const json = await fetchJson(`${base}/seedbox/${encodeURIComponent(id)}`, { headers: auth }, timeoutMs, 'Debrid-Link info');
    if (json && json.success === false) throw new Error(`Debrid-Link info: ${json.error || 'error'}`);
    const value = json && json.value;
    if (!value) return null;
    const percent = Number(value.downloadPercent);
    const files = Array.isArray(value.files) ? value.files : [];
    if (percent >= 100 || (files.length && files.some((file) => file && file.downloadUrl))) return value;
    return null;
  }, { timeoutMs, label: 'Debrid-Link download' });

  const files = Array.isArray(ready.files) ? ready.files : [];
  const chosen = files[fileIdx != null && files[fileIdx] ? fileIdx : largestFileIndex(files.map((file) => ({ size: file.size, name: file.name })))] || files[0];
  const url = chosen && chosen.downloadUrl;
  if (!url) throw new Error('Debrid-Link: no download URL');
  return url;
}

/* ------------------------------------------------------------------ *
 * Offcloud
 * ------------------------------------------------------------------ */

async function resolveOffcloud({ apiKey, infoHash, fileIdx, filename, timeoutMs }) {
  const magnet = magnetFor(infoHash, filename);
  const added = await fetchJson(`https://offcloud.com/api/cloud?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: magnet })
  }, timeoutMs, 'Offcloud add');
  const requestId = added && (added.requestId || added.request_id || added.id);
  if (!requestId) throw new Error('Offcloud: no request id');

  const ready = await pollUntil(async () => {
    const json = await fetchJson(
      `https://offcloud.com/api/cloud/status/${encodeURIComponent(requestId)}?key=${encodeURIComponent(apiKey)}`,
      {},
      timeoutMs,
      'Offcloud status'
    );
    if (!json) return null;
    const status = String(json.status || '').toLowerCase();
    if (json.url || (Array.isArray(json.links) && json.links.length)) return json;
    if (status === 'downloaded' || status === 'complete' || status === 'completed') return json;
    if (status === 'error' || status === 'failed') throw new Error('Offcloud: download failed');
    return null;
  }, { timeoutMs, label: 'Offcloud download' });

  const links = Array.isArray(ready.links) ? ready.links : [];
  const url = links[fileIdx != null && links[fileIdx] ? fileIdx : 0] || links[0] || ready.url;
  if (!url) throw new Error('Offcloud: no download URL');
  return url;
}

/* ------------------------------------------------------------------ *
 * Public entry point
 * ------------------------------------------------------------------ */

const RESOLVERS = {
  realdebrid: resolveRealDebrid,
  alldebrid: resolveAllDebrid,
  torbox: resolveTorBox,
  premiumize: resolvePremiumize,
  debridlink: resolveDebridLink,
  offcloud: resolveOffcloud
};

export function supportsResolve(serviceId) {
  return typeof RESOLVERS[serviceId] === 'function';
}

// In-flight deduplication map: cacheKey -> Promise<url>
const inFlightMap = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function resolveDebridStream({ serviceId, apiKey, infoHash, fileIdx, filename, timeoutMs }) {
  const hash = String(infoHash || '').toLowerCase();
  if (!supportsResolve(serviceId)) throw new Error(`Unsupported debrid service: ${serviceId}`);
  if (!apiKey) throw new Error('Missing debrid API key');
  if (!isHash(hash)) throw new Error('Invalid infoHash');

  const idx = Number.isInteger(fileIdx) && fileIdx >= 0 ? fileIdx : null;
  const cacheKey = `${serviceId}:${keyHash(apiKey)}:${hash}:${idx == null ? 'null' : idx}`;

  // Check cache first (only positive cache - successful URLs)
  const cached = cacheGet(resolveCache, cacheKey);
  if (cached) {
    console.log(`[resolve] Cache HIT for ${serviceId}/${hash}/${idx}`);
    return cached;
  }

  // Deduplicate concurrent resolutions of the same stream.
  const existing = inFlightMap.get(cacheKey);
  if (existing) {
    console.log(`[resolve] In-flight request found for ${serviceId}/${hash}/${idx}, waiting...`);
    return existing;
  }

  console.log(`[resolve] Cache MISS for ${serviceId}/${hash}/${idx}, resolving... (apiKey: ${maskApiKey(apiKey)})`);

  const budget = Math.max(5000, Math.min(Number(timeoutMs) || 15000, 30000));
  const deadline = Date.now() + budget;

  const task = (async () => {
    let lastError = null;

    // One quick retry max, and only for 429. 451/401/403 fail immediately.
    for (let attempt = 0; attempt <= 1; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining < 1000) break;
      try {
        const url = await RESOLVERS[serviceId]({
          apiKey,
          infoHash: hash,
          fileIdx: idx,
          filename,
          timeoutMs: remaining
        });
        if (!url) throw new Error('Resolver returned no URL');

        // Only cache successful URLs (positive cache)
        cacheSet(resolveCache, cacheKey, url, RESOLVE_TTL);
        console.log(`[resolve] Resolved ${serviceId}/${hash}/${idx} -> ${url.substring(0, 80)}...`);
        return url;
      } catch (err) {
        lastError = err;
        const message = errorMessage(err);
        console.error(`[resolve] ERROR ${serviceId}/${hash}/${idx} (attempt ${attempt + 1}/2): ${message}`);

        if (isRateLimited(err) && attempt === 0) {
          const waitMs = Math.min(500, Math.max(0, deadline - Date.now()));
          if (waitMs > 0) {
            console.log(`[resolve] Rate limited (429), retrying once in ${waitMs}ms...`);
            await sleep(waitMs);
            continue;
          }
        }
        break;
      }
    }

    throw lastError || new Error(`${serviceId}: resolution timed out`);
  })();

  inFlightMap.set(cacheKey, task);
  // Always clean up, on success and on error, so failed resolutions do not
  // leave a rejected promise stuck in the map for later requests.
  task.then(
    () => { if (inFlightMap.get(cacheKey) === task) inFlightMap.delete(cacheKey); },
    () => { if (inFlightMap.get(cacheKey) === task) inFlightMap.delete(cacheKey); }
  );
  return task;
}

export function __resetResolveCacheForTests() {
  resolveCache.clear();
  inFlightMap.clear();
}

export function __resolveStateForTests() {
  return { cached: resolveCache.size, inFlight: inFlightMap.size };
}

export function __setResolverForTests(serviceId, resolver) {
  const previous = RESOLVERS[serviceId];
  if (resolver) RESOLVERS[serviceId] = resolver;
  else delete RESOLVERS[serviceId];
  return previous;
}
