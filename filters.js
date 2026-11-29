export const RESOLUTION_RANK = { '480p': 480, '720p': 720, '1080p': 1080, '2160p': 2160, '4k': 2160 };

export function resolutionRank(resolution) {
  if (!resolution) return null;
  const key = String(resolution).toLowerCase();
  if (RESOLUTION_RANK[key] != null) return RESOLUTION_RANK[key];
  const match = key.match(/(\d{3,4})/);
  return match ? parseInt(match[1], 10) : null;
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildKeywordRegexes(csv) {
  if (!csv) return [];
  return csv
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((keyword) => new RegExp(`(^|[^a-z0-9])${escapeRegExp(keyword)}([^a-z0-9]|$)`, 'i'));
}

export function parseLanguageSet(csv) {
  return new Set(
    String(csv || '')
      .split(',')
      .map((entry) => entry.trim().toUpperCase())
      .filter(Boolean)
  );
}

function languageMatches(include, languages) {
  if (!include.size) return true;
  const langs = languages || [];
  if (langs.some((code) => include.has(code))) return true;
  // A MULTI stream is considered to carry every requested language.
  if (langs.includes('MULTI') && [...include].some((code) => code !== 'MULTI')) return true;
  return false;
}

function languageExcluded(exclude, languages) {
  if (!exclude.size) return false;
  return (languages || []).some((code) => exclude.has(code));
}

// CAM/TS/TC/SCREENER-style sources. Word boundaries keep "DTS" out of "TS".
const CAM_REGEX = /\b(?:CAM|CAMRIP|TS|TELESYNC|TC|TELECINE|SCREENER|DVDSCR|HDCAM|WORKPRINT)\b/i;

export function createFilter(config, deps) {
  const filters = (config && config.filters) || {};
  const debrid = (config && config.debrid) || {};

  const excludeRegexes = buildKeywordRegexes(filters.excludeKeywords);
  const legacyLanguageRegexes = buildKeywordRegexes(filters.languageExclude);
  const audioInclude = parseLanguageSet(filters.audioLanguageInclude);
  const audioExclude = parseLanguageSet(filters.audioLanguageExclude);
  const subtitleInclude = parseLanguageSet(filters.subtitleLanguageInclude);
  const subtitleExclude = parseLanguageSet(filters.subtitleLanguageExclude);

  const minRank = resolutionRank(filters.minResolution);
  const maxRank = resolutionRank(filters.maxResolution);
  const only4k = !!filters.only4k;
  const only1080p = !!filters.only1080p;
  const remuxOnly = !!filters.remuxOnly;
  const hdrOnly = !!filters.hdrOnly;
  const excludeCam = filters.excludeCam !== false;

  return function filterReason(item) {
    const text = item.searchText || item.title || '';

    if (debrid.hideUncached && !deps.isCached(item)) return 'hideUncached';

    const meta = deps.meta(item);
    const rich = deps.rich(item);
    const rank = deps.rank(item);

    if (excludeCam && CAM_REGEX.test(text)) return 'excludeCam';
    if (excludeRegexes.some((re) => re.test(text))) return 'excludeKeyword';
    if (legacyLanguageRegexes.some((re) => re.test(text))) return 'excludeLanguage';

    if (audioInclude.size && !languageMatches(audioInclude, rich.languages)) return 'audioLanguageInclude';
    if (audioExclude.size && languageExcluded(audioExclude, rich.languages)) return 'audioLanguageExclude';

    if (subtitleInclude.size) {
      if (!rich.subtitles || !rich.subtitles.present) return 'subtitleLanguageInclude';
      if (!languageMatches(subtitleInclude, rich.subtitles.languages)) return 'subtitleLanguageInclude';
    }
    if (subtitleExclude.size && rich.subtitles && rich.subtitles.present
      && languageExcluded(subtitleExclude, rich.subtitles.languages)) {
      return 'subtitleLanguageExclude';
    }

    if (minRank != null && rank != null && rank < minRank) return 'minResolution';
    if (maxRank != null && rank != null && rank > maxRank) return 'maxResolution';

    if (only4k && !(rank >= 2160)) return 'only4k';
    if (only1080p && rank !== 1080) return 'only1080p';
    if (remuxOnly && meta.sourceQuality !== 'REMUX') return 'remuxOnly';
    if (hdrOnly && !rich.hdr) return 'hdrOnly';

    return null;
  };
}
