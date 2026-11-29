import fetch from 'node-fetch';

const HEX40 = /^[0-9a-f]{40}$/i;
const POS_TTL = 10 * 60 * 1000;
const NEG_TTL = 5 * 60 * 1000;
const ERR_TTL = 60 * 1000;
const MEM_LIMIT = 20000;

const memCache = new Map();

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function fresh(entry) {
  return entry && Date.now() - entry.ts < entry.ttl;
}

function prune() {
  if (memCache.size < MEM_LIMIT) return;
  const now = Date.now();
  for (const [key, entry] of memCache) {
    if (now - entry.ts >= entry.ttl) memCache.delete(key);
  }
}

async function fetchJson(url, options, timeoutMs, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (res.status === 401 || res.status === 403) throw new Error(`${label} rejected (${res.status})`);
    if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`${label} timeout (${timeoutMs}ms)`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function hashOf(value) {
  const match = String(value == null ? '' : value).match(/[0-9a-f]{40}/i);
  return match ? match[0].toLowerCase() : null;
}

/* ------------------------------------------------------------------ *
 * Response parsers (exported for tests)
 * ------------------------------------------------------------------ */

export function parseRealDebrid(json) {
  const cached = new Set();
  for (const [hash, info] of Object.entries(json || {})) {
    if (!HEX40.test(hash)) continue;
    const rd = info && (info.rd || info.RD);
    if (Array.isArray(rd) && rd.length > 0) cached.add(hash.toLowerCase());
  }
  return cached;
}

export function parseAllDebrid(json) {
  const cached = new Set();
  const magnets = json && json.data && Array.isArray(json.data.magnets) ? json.data.magnets : [];
  for (const magnet of magnets) {
    if (!magnet) continue;
    const isInstant = magnet.instant === true || magnet.cached === true;
    if (!isInstant) continue;
    const hash = hashOf(magnet.hash || magnet.magnet);
    if (hash) cached.add(hash);
  }
  return cached;
}

export function parseTorBox(json) {
  const cached = new Set();
  const data = json && json.data !== undefined ? json.data : json;
  if (Array.isArray(data)) {
    for (const entry of data) {
      if (typeof entry === 'string') {
        const hash = hashOf(entry);
        if (hash) cached.add(hash);
      } else if (entry && typeof entry === 'object') {
        const hash = hashOf(entry.hash || entry.infoHash || entry.hashString);
        if (hash) cached.add(hash);
      }
    }
  } else if (data && typeof data === 'object') {
    for (const [key, value] of Object.entries(data)) {
      if (HEX40.test(key) && value) cached.add(key.toLowerCase());
    }
  }
  return cached;
}

export function parsePremiumize(json) {
  const cached = new Set();
  const response = json && json.response ? json.response : {};
  for (const [key, value] of Object.entries(response)) {
    if (value === true && HEX40.test(key)) cached.add(key.toLowerCase());
  }
  return cached;
}

export function parseDebridLink(json) {
  const cached = new Set();
  const value = json && json.value;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, flag] of Object.entries(value)) {
      if (flag && HEX40.test(key)) cached.add(key.toLowerCase());
    }
  }
  return cached;
}

export function parseOffcloudInfo(json) {
  const cached = new Set();
  let recognized = false;

  const add = (value) => {
    const hash = hashOf(value);
    if (hash) cached.add(hash);
  };
  const consider = (item) => {
    if (item == null) return;
    if (typeof item === 'string') {
      recognized = true;
      add(item);
      return;
    }
    if (typeof item !== 'object') return;
    recognized = true;
    const flag = item.cached === true || item.available === true || item.instant === true || item.status === 'cached';
    if (flag) add(item.hash || item.infoHash || item.url || item.magnet);
  };

  if (Array.isArray(json)) {
    json.forEach(consider);
  } else if (json && typeof json === 'object') {
    if (Array.isArray(json.available)) {
      recognized = true;
      json.available.forEach(add);
    }
    const list = json.data || json.items || json.results || json.files;
    if (Array.isArray(list)) list.forEach(consider);
    for (const [key, value] of Object.entries(json)) {
      if (HEX40.test(key) && value) {
        recognized = true;
        cached.add(key.toLowerCase());
      }
    }
  }

  return { recognized, cached };
}

/* ------------------------------------------------------------------ *
 * Service adapters
 * ------------------------------------------------------------------ */

async function checkRealDebrid(hashes, apiKey, timeoutMs) {
  const cached = new Set();
  for (const group of chunk(hashes, 100)) {
    const url = `https://api.real-debrid.com/rest/1.0/torrents/instantAvailability/${group.join('/')}`;
    const json = await fetchJson(url, { headers: { Authorization: `Bearer ${apiKey}` } }, timeoutMs, 'Real-Debrid');
    console.log('[RD] API response keys:', Object.keys(json || {}).length, 'first few:', Object.keys(json || {}).slice(0, 5));
    const parsed = parseRealDebrid(json);
    console.log('[RD] Parsed cached:', parsed.size, 'hashes');
    for (const hash of parseRealDebrid(json)) cached.add(hash);
  }
  return cached;
}

async function checkAllDebrid(hashes, apiKey, timeoutMs) {
  const cached = new Set();
  for (const group of chunk(hashes, 100)) {
    const body = new URLSearchParams();
    for (const hash of group) body.append('magnets[]', hash);
    const url = `https://api.alldebrid.com/v4/magnet/instant?agent=stremio-dmm-keyless&apikey=${encodeURIComponent(apiKey)}`;
    const json = await fetchJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    }, timeoutMs, 'AllDebrid');
    if (json && json.status && json.status !== 'success') {
      throw new Error(`AllDebrid ${(json.error && (json.error.message || json.error.code)) || 'error'}`);
    }
    for (const hash of parseAllDebrid(json)) cached.add(hash);
  }
  return cached;
}

async function checkTorBox(hashes, apiKey, timeoutMs) {
  const cached = new Set();
  for (const group of chunk(hashes, 100)) {
    const url = `https://api.torbox.app/v1/api/torrents/checkcached?hash=${group.join(',')}&format=list&list_files=false`;
    const json = await fetchJson(url, { headers: { Authorization: `Bearer ${apiKey}` } }, timeoutMs, 'TorBox');
    if (json && json.success === false) {
      throw new Error(`TorBox ${json.detail || json.error || 'error'}`);
    }
    for (const hash of parseTorBox(json)) cached.add(hash);
  }
  return cached;
}

async function checkPremiumize(hashes, apiKey, timeoutMs) {
  const cached = new Set();
  for (const group of chunk(hashes, 100)) {
    const params = new URLSearchParams();
    params.set('apikey', apiKey);
    for (const hash of group) params.append('items[]', hash);
    const url = `https://www.premiumize.me/api/cache/check?${params.toString()}`;
    const json = await fetchJson(url, {}, timeoutMs, 'Premiumize');
    if (json && json.status && json.status !== 'success') {
      throw new Error(`Premiumize ${json.message || 'error'}`);
    }
    for (const hash of parsePremiumize(json)) cached.add(hash);
  }
  return cached;
}

async function checkDebridLink(hashes, apiKey, timeoutMs) {
  const cached = new Set();
  for (const group of chunk(hashes, 100)) {
    const url = `https://debrid-link.com/api/v2/seedbox/cached/${group.join(',')}`;
    const json = await fetchJson(url, { headers: { Authorization: `Bearer ${apiKey}` } }, timeoutMs, 'Debrid-Link');
    if (json && json.success === false) {
      throw new Error(`Debrid-Link ${json.error || 'error'}`);
    }
    for (const hash of parseDebridLink(json)) cached.add(hash);
  }
  return cached;
}

async function checkOffcloud(hashes, apiKey, timeoutMs) {
  const magnets = hashes.map((hash) => `magnet:?xt=urn:btih:${hash}`);

  // Newer endpoint (Bearer auth + JSON body). Fall back to legacy on failure.
  try {
    const json = await fetchJson('https://offcloud.com/api/cache/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ urls: magnets, includeFiles: false })
    }, timeoutMs, 'Offcloud');
    const parsed = parseOffcloudInfo(json);
    if (parsed.recognized) return parsed.cached;
  } catch {
    /* fall through to legacy endpoint */
  }

  const json = await fetchJson(
    `https://offcloud.com/api/cache?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes })
    },
    timeoutMs,
    'Offcloud'
  );
  return parseOffcloudInfo(json).cached;
}

export const DEBRID_SERVICES = {
  realdebrid: { id: 'realdebrid', label: 'Real-Debrid', badge: 'RD+', icon: '⚡', supportsCheck: true, supportsResolve: true, check: checkRealDebrid },
  alldebrid: { id: 'alldebrid', label: 'AllDebrid', badge: 'AD+', icon: '☁️', supportsCheck: true, supportsResolve: true, check: checkAllDebrid },
  torbox: { id: 'torbox', label: 'TorBox', badge: 'TB+', icon: '📦', supportsCheck: true, supportsResolve: true, check: checkTorBox },
  premiumize: { id: 'premiumize', label: 'Premiumize', badge: 'PM+', icon: '💠', supportsCheck: true, supportsResolve: true, check: checkPremiumize },
  debridlink: { id: 'debridlink', label: 'Debrid-Link', badge: 'DL+', icon: '🔗', supportsCheck: true, supportsResolve: true, check: checkDebridLink },
  offcloud: { id: 'offcloud', label: 'Offcloud', badge: 'OC+', icon: '🌥️', supportsCheck: true, supportsResolve: true, check: checkOffcloud },
  highway: { id: 'highway', label: 'Highway', badge: 'HW+', icon: '🛣️', supportsCheck: false, supportsResolve: false, check: null }
};

/* ------------------------------------------------------------------ *
 * Orchestration with short-lived in-memory cache
 * ------------------------------------------------------------------ */

export async function checkCacheForHashes(hashes, services, timeoutMs) {
  const map = new Map();
  const errors = [];
  const checkedServices = [];

  const unique = [...new Set((hashes || [])
    .map((hash) => String(hash || '').toLowerCase())
    .filter((hash) => HEX40.test(hash)))];

  if (!unique.length) return { map, errors, checkedServices };

  const enabled = (services || []).filter(
    (svc) => svc && svc.apiKey && svc.service && svc.service.supportsCheck !== false && typeof svc.service.check === 'function'
  );
  if (!enabled.length) return { map, errors, checkedServices };

  const budget = Math.max(1200, Math.min(Number(timeoutMs) || 3000, 5000));

  const results = await Promise.all(enabled.map(async (svc) => {
    const key = svc.id;
    const cached = new Set();
    const toCheck = [];
    let degraded = false;

    for (const hash of unique) {
      const entry = memCache.get(`${key}:${hash}`);
      if (fresh(entry)) {
        if (entry.cached) cached.add(hash);
        else if (entry.error) degraded = true;
      } else {
        toCheck.push(hash);
      }
    }

    let error = null;
    if (toCheck.length) {
      try {
        const found = await svc.service.check(toCheck, svc.apiKey, budget);
        const now = Date.now();
        for (const hash of toCheck) {
          const isCached = found.has(hash);
          memCache.set(`${key}:${hash}`, {
            cached: isCached,
            ts: now,
            ttl: isCached ? POS_TTL : NEG_TTL
          });
          if (isCached) cached.add(hash);
        }
      } catch (err) {
        error = err && err.message ? err.message : String(err);
        const now = Date.now();
        for (const hash of toCheck) {
          memCache.set(`${key}:${hash}`, { cached: false, ts: now, ttl: ERR_TTL, error: true });
        }
      }
    }

    // A recent failure cached for a few seconds still means we cannot trust
    // this service right now: report it as degraded so callers can fall back.
    if (!error && degraded) error = 'recent check failed (cached)';

    return { id: key, label: svc.service.label, cached, error };
  }));

  for (const result of results) {
    checkedServices.push({
      id: result.id,
      label: result.label,
      cached: result.cached.size,
      error: result.error
    });
    if (result.error) errors.push(`${result.label}: ${result.error}`);
    for (const hash of result.cached) {
      if (!map.has(hash)) map.set(hash, new Set());
      map.get(hash).add(result.id);
    }
  }

  prune();
  return { map, errors, checkedServices };
}

export function __resetCacheForTests() {
  memCache.clear();
}
