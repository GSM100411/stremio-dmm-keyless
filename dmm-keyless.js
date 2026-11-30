const ADDONS = [
  { name: 'Torrentio', baseUrl: 'https://torrentio.strem.fun', providerConfig: true },
  { name: 'Peerflix', baseUrl: 'https://addon.peerflix.mov', providerConfig: true },
  { name: 'TorrentsDB', baseUrl: 'https://torrentsdb.com', providerConfig: false }
];

const REGEX = {
  SEASON_EPISODE: /\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i,
  CROSS_EPISODE: /\b(\d{1,2})x(\d{1,3})\b/i,
  SEASON: /\b(?:S|Season|Saison)\s*(\d{1,2})\b/i,
  EPISODE: /\b(?:E|Episode|Épisode)\s*(\d{1,3})\b/i,
  YEAR: /\b(19|20)\d{2}\b/,
  IMDB_ID: /^tt\d{5,}$/i,
  HEX_HASH: /^[0-9a-f]{40}$/i,
  HASH_IN_URL: /(?<![0-9a-f])([0-9a-f]{40})(?![0-9a-f])/i,
  SEEDERS: /👤\s*(\d+)/,
  SIZE: /💾\s*([\d.,]+\s*[KMGT]i?B)/i,
  WHITESPACE: /\s+/,
  REGION: /\b(?:USA|US|UK|AU|CA)\b/i,
  NOISE_TOKENS: /(?<![a-z0-9])(?:2160p|1080p|720p|480p|4k|uhd|blu-?ray|bdrip|brrip|web-?dl|webrip|hdtv|dvdrip|x264|x265|h264|h265|hevc|av1|10bit|8bit|remux|aac|ac3|dts|ddp?5[.\s]?1|atmos)(?![a-z0-9])/i
};

function cleanQuery(query) {
  const cleaned = query
    .replace(REGEX.NOISE_TOKENS, ' ')
    .replace(REGEX.WHITESPACE, ' ')
    .trim();
  return cleaned || query.trim();
}

function titleQuery(query) {
  const cleaned = cleanQuery(query);
  const stripped = cleaned
    .replace(REGEX.SEASON_EPISODE, ' ')
    .replace(REGEX.CROSS_EPISODE, ' ')
    .replace(REGEX.SEASON, ' ')
    .replace(REGEX.EPISODE, ' ')
    .replace(REGEX.WHITESPACE, ' ')
    .trim();
  return stripped || cleaned;
}

function titleQueries(query) {
  const base = titleQuery(query);
  const candidates = new Set([base]);
  const withoutRegion = base.replace(REGEX.REGION, ' ').replace(REGEX.WHITESPACE, ' ').trim();
  if (withoutRegion) candidates.add(withoutRegion);
  return Array.from(candidates);
}

function parseSeasonEpisode(query) {
  const seMatch = query.match(REGEX.SEASON_EPISODE);
  if (seMatch) {
    const season = parseInt(seMatch[1]);
    if (season) return { season, episode: parseInt(seMatch[2]) || null };
  }
  const crossMatch = query.match(REGEX.CROSS_EPISODE);
  if (crossMatch) {
    const season = parseInt(crossMatch[1]);
    if (season) return { season, episode: parseInt(crossMatch[2]) || null };
  }
  const seasonMatch = query.match(REGEX.SEASON);
  const episodeMatch = query.match(REGEX.EPISODE);
  const season = seasonMatch ? parseInt(seasonMatch[1]) : null;
  const episode = episodeMatch ? parseInt(episodeMatch[1]) : null;
  if (season === null && episode === null) return null;
  return { season: season || 1, episode };
}

function rootUrl(baseUrl) {
  const trimmed = baseUrl.trim().replace(/\/$/, '');
  const root = trimmed.substringBefore?.('/api/torznab') || trimmed.split('/api/torznab')[0];
  return root.replace(/\/api$/, '').replace(/\/$/, '') || 'https://debridmediamanager.com';
}

function buildTitleSearchUrl(baseUrl, query) {
  const root = rootUrl(baseUrl);
  return `${root}/api/search/title?keyword=${encodeURIComponent(query)}`;
}

function parseTitleResults(body) {
  try {
    const data = JSON.parse(body);
    const results = data.results || [];
    return results
      .map(item => {
        const imdbId = (item.imdbid || item.id || '').trim();
        if (!REGEX.IMDB_ID.test(imdbId)) return null;
        const type = (item.type || '').toLowerCase();
        if (!['movie', 'show', 'series'].includes(type)) return null;
        return {
          imdbId,
          type,
          title: item.title || '',
          year: item.year ? parseInt(item.year) : null,
          score: item.score ? parseInt(item.score) : 0,
          distance: item.distance ? parseInt(item.distance) : 0
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function selectTitle(results, query) {
  if (!results.length) return null;
  const seasonEpisode = parseSeasonEpisode(query);
  const typeHint = seasonEpisode ? 'show' : query.toLowerCase().includes('movie') ? 'movie' : null;
  const yearMatch = query.match(REGEX.YEAR);
  const year = yearMatch ? parseInt(yearMatch[0]) : null;

  let candidates = results.filter(m => 
    !typeHint || m.type === typeHint || (typeHint === 'show' && m.type === 'series')
  );
  if (!candidates.length) candidates = results;

  const relevant = candidates.filter(m => m.score > 0 || m.distance === 0);
  if (!relevant.length) return null;

  if (year) {
    const withYear = relevant.find(m => m.year === year);
    if (withYear) return withYear;
  }
  return relevant[0];
}

function buildStreamUrl(addonBaseUrl, imdbId, type, season, episode, providerConfig = true) {
  const kind = (type === 'show' || type === 'series') ? 'series' : 'movie';
  const id = (kind === 'series' && season != null && episode != null)
    ? `${imdbId}:${season}:${episode}`
    : imdbId;
  const configured = providerConfig ? '/realdebrid=real-debrid-key' : '';
  return `${addonBaseUrl.replace(/\/$/, '')}${configured}/stream/${kind}/${id}.json`;
}

function buildStreamRequests(addon, imdbId, type, season, episode) {
  const requests = [];
  if (addon.providerConfig !== false) {
    requests.push({
      addon,
      configured: true,
      url: buildStreamUrl(addon.baseUrl, imdbId, type, season, episode, true)
    });
  }
  // The plain endpoint returns *every* indexed torrent. The provider-configured
  // endpoint only keeps the provider's cached subset, so querying both recovers
  // torrents that DMM shows but the cached-only view hides.
  requests.push({
    addon,
    configured: false,
    url: buildStreamUrl(addon.baseUrl, imdbId, type, season, episode, false)
  });
  return requests;
}

function normalizeNumber(raw) {
  let text = String(raw == null ? '' : raw).trim();
  if (!text) return NaN;

  const hasComma = text.includes(',');
  const hasDot = text.includes('.');
  if (hasComma && hasDot) {
    // The last separator is the decimal one; the other is a thousands separator.
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(',', '.');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = text.split(',');
    if (parts.length === 2 && parts[0] === '0') {
      text = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 2 && parts[1].length <= 2) {
      text = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0] !== '0' && parts[0].length <= 3) {
      text = parts.join('');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = text.split('.');
    // Multiple dots can only be thousands grouping ("1.234.567").
    if (parts.length > 2) text = parts.join('');
  }

  return parseFloat(text);
}

const SI_MULTIPLIERS = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
const BINARY_MULTIPLIERS = { KIB: 1024, MIB: 1024 ** 2, GIB: 1024 ** 3, TIB: 1024 ** 4 };

function parseSize(sizeText) {
  if (!sizeText) return 0;
  const match = String(sizeText).match(/([\d.,]+)\s*([KMGT]i?B)/i);
  if (!match) return 0;
  const value = normalizeNumber(match[1]);
  if (!Number.isFinite(value) || value <= 0) return 0;
  const unit = match[2].toUpperCase();
  const factor = BINARY_MULTIPLIERS[unit] || SI_MULTIPLIERS[unit] || 1;
  return Math.floor(value * factor);
}

function formatSize(bytes) {
  let amount = Number(bytes);
  if (!Number.isFinite(amount) || amount <= 0) return '0 B';

  // Keep "GB" consistent with the decimal sizes shown by DMM/Torrentio
  // (61.44 GB stays 61.44 GB instead of becoming 57.2 GiB).
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (amount >= 1000 && i < units.length - 1) {
    amount /= 1000;
    i++;
  }

  let text = amount.toFixed(2);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return `${text} ${units[i]}`;
}

function parseStreamsDetailed(body, source, fallbackTitle, rdSelected, cachedOnly, seasonOnly) {
  const stats = { total: 0, kept: 0, invalidTitle: 0, invalidHash: 0, seasonMismatch: 0, parseError: 0 };
  try {
    const data = JSON.parse(body);
    const streams = data.streams || [];
    stats.total = streams.length;
    const items = [];

    for (const stream of streams) {
      const item = parseStreamItem(stream, source, fallbackTitle, rdSelected, cachedOnly, seasonOnly, stats);
      if (item) items.push(item);
    }
    stats.kept = items.length;
    const merged = mergeItems(items);
    return { items: merged, stats };
  } catch {
    stats.parseError += 1;
    return { items: [], stats };
  }
}

function parseStreams(body, source, fallbackTitle, rdSelected, cachedOnly, seasonOnly) {
  return parseStreamsDetailed(body, source, fallbackTitle, rdSelected, cachedOnly, seasonOnly).items;
}

const FREE_CACHE_PREFIX = {
  RD: 'realdebrid',
  AD: 'alldebrid',
  TB: 'torbox',
  PM: 'premiumize',
  DL: 'debridlink',
  OC: 'offcloud',
  HW: 'highway'
};

function detectFreeCacheService(name) {
  const match = (name || '').match(/^\s*\[([A-Z]{2})\+\]/i);
  if (!match) return null;
  return FREE_CACHE_PREFIX[match[1].toUpperCase()] || null;
}

function extractFileIdx(url, hash, stream) {
  if (Number.isInteger(stream.fileIdx)) return stream.fileIdx;
  if (!url || !hash) return null;
  const segments = url.split('/');
  const hashIndex = segments.findIndex((segment) => segment.toLowerCase() === hash);
  if (hashIndex < 0) return null;
  const next = segments[hashIndex + 1];
  if (next === 'null') {
    const candidate = parseInt(segments[hashIndex + 2], 10);
    return Number.isInteger(candidate) ? candidate : null;
  }
  if (/^\d+$/.test(next || '')) {
    const candidate = parseInt(next, 10);
    return Number.isInteger(candidate) ? candidate : null;
  }
  return null;
}

function parseStreamItem(stream, source, fallbackTitle, rdSelected, cachedOnly, seasonOnly, stats) {
  const name = stream.name || '';
  const rawTitle = stream.title || '';
  const lines = rawTitle.split('\n');
  const releaseTitle = lines[0]?.trim() || '';
  const metadata = lines.slice(1).join(' ');
  const filename = stream.behaviorHints?.filename?.trim() || '';
  const title = releaseTitle || filename || fallbackTitle;
  if (!title) {
    if (stats) stats.invalidTitle += 1;
    return null;
  }
  if (seasonOnly != null && !matchesSeason(title, seasonOnly)) {
    if (stats) stats.seasonMismatch += 1;
    return null;
  }

  const url = stream.url || '';
  const hash = (stream.infoHash || url.match(REGEX.HASH_IN_URL)?.[1] || '').toLowerCase();
  if (!REGEX.HEX_HASH.test(hash)) {
    if (stats) stats.invalidHash += 1;
    return null;
  }

  const freeCachedService = detectFreeCacheService(name);
  const freeCached = !!freeCachedService;

  const nameLines = name.split('\n').map((line) => line.trim()).filter(Boolean);
  const nameExtra = nameLines.slice(1).join(' ');
  const nameFirstLine = (nameLines[0] || '')
    .replace(/^\s*\[[^\]]*\]\s*/, '')
    .replace(/\b(Torrentio|Peerflix)\b/gi, '')
    .trim();
  const nameMeta = [nameFirstLine, nameExtra].filter(Boolean).join(' ');

  const seeders = parseInt(metadata.match(REGEX.SEEDERS)?.[1] || '0');
  const sizeText = metadata.match(REGEX.SIZE)?.[1];
  const sizeBytes = parseSize(sizeText);

  const variantSource = filename || url.split(`/${hash}/`)[1] || hash;
  const episodeMarker = variantSource.match(REGEX.SEASON_EPISODE)?.[0] || variantSource.match(REGEX.CROSS_EPISODE)?.[0];
  const isFileVariant = episodeMarker && variantSource !== hash;
  const variantId = isFileVariant ? `${hash}|${variantSource}` : hash;

  const displayTitle = filename && episodeMarker && !title.toLowerCase().includes(episodeMarker.toLowerCase())
    ? `${title} — ${filename.split('/').pop()}`
    : title;

  const magnet = `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(displayTitle)}`;

  return {
    id: variantId,
    title: displayTitle,
    filename: filename || '',
    infoHash: hash,
    fileIdx: extractFileIdx(url, hash, stream),
    nameMeta,
    searchText: `${title} ${nameMeta} ${filename}`.trim(),
    sizeBytes,
    formattedSize: formatSize(sizeBytes),
    seeders: Math.max(0, seeders),
    leechers: 0,
    magnetUrl: magnet,
    pageUrl: '',
    sourceId: source.id,
    sourceName: source.name,
    uploadDateMillis: 0,
    isRss: true,
    freeCached,
    freeCachedService,
    cachedBy: [],
    cacheCheckedBy: []
  };
}

function matchesSeason(title, season) {
  return new RegExp(`(?<![a-z0-9])(?:s|season|saison)\\s*0?${season}(?!\\d)`, 'i').test(title);
}

function mergeItems(items) {
  const merged = new Map();
  for (const item of items) {
    const existing = merged.get(item.id);
    if (!existing) {
      merged.set(item.id, item);
    } else {
      merged.set(item.id, {
        ...existing,
        seeders: Math.max(existing.seeders, item.seeders),
        sizeBytes: existing.sizeBytes || item.sizeBytes,
        formattedSize: existing.formattedSize && existing.formattedSize !== '0 B'
          ? existing.formattedSize
          : item.formattedSize,
        filename: existing.filename || item.filename,
        freeCached: existing.freeCached || item.freeCached,
        freeCachedService: existing.freeCachedService || item.freeCachedService,
        cachedBy: [...new Set([...existing.cachedBy, ...item.cachedBy])],
        cacheCheckedBy: [...new Set([...existing.cacheCheckedBy, ...item.cacheCheckedBy])]
      });
    }
  }
  return Array.from(merged.values())
    .sort((a, b) => b.seeders - a.seeders || b.sizeBytes - a.sizeBytes);
}

export { ADDONS, cleanQuery, titleQueries, parseSeasonEpisode, buildTitleSearchUrl, parseTitleResults, selectTitle, buildStreamUrl, buildStreamRequests, parseStreams, parseStreamsDetailed, mergeItems, parseSize, formatSize };