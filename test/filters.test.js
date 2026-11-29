import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFilter, resolutionRank, parseLanguageSet } from '../filters.js';

function makeDeps({ meta = {}, rich = { languages: [], subtitles: { present: false, languages: [] }, hdr: null }, cached = false, rank = null } = {}) {
  return {
    isCached: () => cached,
    meta: () => meta,
    rich: () => rich,
    rank: () => rank
  };
}

test('resolutionRank returns null for empty/unknown', () => {
  assert.equal(resolutionRank(''), null);
  assert.equal(resolutionRank(null), null);
  assert.equal(resolutionRank('unknown'), null);
  assert.equal(resolutionRank('1080p'), 1080);
  assert.equal(resolutionRank('4k'), 2160);
  assert.equal(resolutionRank('2160p'), 2160);
});

test('parseLanguageSet parses CSV and uppercases', () => {
  const set = parseLanguageSet('fr, en, MULTI');
  assert.deepEqual([...set].sort(), ['EN', 'FR', 'MULTI']);
});

test('createFilter defaults keep all items', () => {
  const filter = createFilter({}, makeDeps());
  assert.equal(filter({}), null);
});

test('hideUncached filters uncached when enabled', () => {
  const filter = createFilter({ debrid: { hideUncached: true } }, makeDeps({ cached: false }));
  assert.equal(filter({}), 'hideUncached');
  const filterCached = createFilter({ debrid: { hideUncached: true } }, makeDeps({ cached: true }));
  assert.equal(filterCached({}), null);
});

test('excludeCam removes CAM/TS/TC/SCREENER', () => {
  const filter = createFilter({ filters: { excludeCam: true } }, makeDeps());
  assert.equal(filter({ searchText: 'Movie CAM 1080p' }), 'excludeCam');
  assert.equal(filter({ searchText: 'Movie TS 1080p' }), 'excludeCam');
  assert.equal(filter({ searchText: 'Movie TC 1080p' }), 'excludeCam');
  assert.equal(filter({ searchText: 'Movie SCREENER 1080p' }), 'excludeCam');
  // DTS should not match TS
  assert.equal(filter({ searchText: 'Movie DTS-HD 1080p' }), null);
});

test('only4k keeps 2160p and 4k, drops 1080p', () => {
  const filter = createFilter({ filters: { only4k: true } }, makeDeps({ rank: 2160 }));
  assert.equal(filter({}), null);
  const filter1080 = createFilter({ filters: { only4k: true } }, makeDeps({ rank: 1080 }));
  assert.equal(filter1080({}), 'only4k');
  const filterUnknown = createFilter({ filters: { only4k: true } }, makeDeps({ rank: null }));
  assert.equal(filterUnknown({}), 'only4k');
});

test('only1080p keeps exactly 1080p', () => {
  const filter = createFilter({ filters: { only1080p: true } }, makeDeps({ rank: 1080 }));
  assert.equal(filter({}), null);
  const filter2160 = createFilter({ filters: { only1080p: true } }, makeDeps({ rank: 2160 }));
  assert.equal(filter2160({}), 'only1080p');
  const filter720 = createFilter({ filters: { only1080p: true } }, makeDeps({ rank: 720 }));
  assert.equal(filter720({}), 'only1080p');
});

test('remuxOnly keeps REMUX source quality', () => {
  const filter = createFilter({ filters: { remuxOnly: true } }, makeDeps({ meta: { sourceQuality: 'REMUX' } }));
  assert.equal(filter({}), null);
  const filterBluRay = createFilter({ filters: { remuxOnly: true } }, makeDeps({ meta: { sourceQuality: 'BluRay' } }));
  assert.equal(filterBluRay({}), 'remuxOnly');
  const filterUnknown = createFilter({ filters: { remuxOnly: true } }, makeDeps({ meta: { sourceQuality: null } }));
  assert.equal(filterUnknown({}), 'remuxOnly');
});

test('hdrOnly keeps DV/HDR10', () => {
  const filter = createFilter({ filters: { hdrOnly: true } }, makeDeps({ rich: { hdr: 'DV', languages: [], subtitles: { present: false, languages: [] } } }));
  assert.equal(filter({}), null);
  const filterHDR10 = createFilter({ filters: { hdrOnly: true } }, makeDeps({ rich: { hdr: 'HDR10', languages: [], subtitles: { present: false, languages: [] } } }));
  assert.equal(filterHDR10({}), null);
  const filterNoHDR = createFilter({ filters: { hdrOnly: true } }, makeDeps({ rich: { hdr: null, languages: [], subtitles: { present: false, languages: [] } } }));
  assert.equal(filterNoHDR({}), 'hdrOnly');
});

test('audioLanguageInclude keeps matching languages, MULTI matches any include', () => {
  const base = { filters: { audioLanguageInclude: 'FR,EN' } };
  const filter = createFilter(base, makeDeps({ rich: { languages: ['FR'], subtitles: { present: false, languages: [] }, hdr: null } }));
  assert.equal(filter({}), null);
  const filterEN = createFilter(base, makeDeps({ rich: { languages: ['EN'], subtitles: { present: false, languages: [] }, hdr: null } }));
  assert.equal(filterEN({}), null);
  const filterMulti = createFilter(base, makeDeps({ rich: { languages: ['MULTI'], subtitles: { present: false, languages: [] }, hdr: null } }));
  assert.equal(filterMulti({}), null);
  const filterDE = createFilter(base, makeDeps({ rich: { languages: ['DE'], subtitles: { present: false, languages: [] }, hdr: null } }));
  assert.equal(filterDE({}), 'audioLanguageInclude');
});

test('audioLanguageExclude removes excluded languages, MULTI not excluded', () => {
  const filter = createFilter({ filters: { audioLanguageExclude: 'FR' } }, makeDeps({ rich: { languages: ['FR'], subtitles: { present: false, languages: [] }, hdr: null } }));
  assert.equal(filter({}), 'audioLanguageExclude');
  const filterMulti = createFilter({ filters: { audioLanguageExclude: 'FR' } }, makeDeps({ rich: { languages: ['MULTI'], subtitles: { present: false, languages: [] }, hdr: null } }));
  assert.equal(filterMulti({}), null);
});

test('subtitleLanguageInclude requires subtitles present and matching', () => {
  const filter = createFilter({ filters: { subtitleLanguageInclude: 'FR' } }, makeDeps({ rich: { languages: [], subtitles: { present: true, languages: ['FR'] }, hdr: null } }));
  assert.equal(filter({}), null);
  const filterMulti = createFilter({ filters: { subtitleLanguageInclude: 'FR' } }, makeDeps({ rich: { languages: [], subtitles: { present: true, languages: ['MULTI'] }, hdr: null } }));
  assert.equal(filterMulti({}), null);
  const filterNoSubs = createFilter({ filters: { subtitleLanguageInclude: 'FR' } }, makeDeps({ rich: { languages: [], subtitles: { present: false, languages: [] }, hdr: null } }));
  assert.equal(filterNoSubs({}), 'subtitleLanguageInclude');
  const filterWrongLang = createFilter({ filters: { subtitleLanguageInclude: 'FR' } }, makeDeps({ rich: { languages: [], subtitles: { present: true, languages: ['EN'] }, hdr: null } }));
  assert.equal(filterWrongLang({}), 'subtitleLanguageInclude');
});

test('subtitleLanguageExclude removes excluded subtitle languages', () => {
  const filter = createFilter({ filters: { subtitleLanguageExclude: 'AR' } }, makeDeps({ rich: { languages: [], subtitles: { present: true, languages: ['AR'] }, hdr: null } }));
  assert.equal(filter({}), 'subtitleLanguageExclude');
  const filterMulti = createFilter({ filters: { subtitleLanguageExclude: 'AR' } }, makeDeps({ rich: { languages: [], subtitles: { present: true, languages: ['MULTI'] }, hdr: null } }));
  assert.equal(filterMulti({}), null);
});

test('minResolution and maxResolution filter by rank', () => {
  const filterMin = createFilter({ filters: { minResolution: '1080p' } }, makeDeps({ rank: 720 }));
  assert.equal(filterMin({}), 'minResolution');
  const filterMax = createFilter({ filters: { maxResolution: '1080p' } }, makeDeps({ rank: 2160 }));
  assert.equal(filterMax({}), 'maxResolution');
  const filterPass = createFilter({ filters: { minResolution: '720p', maxResolution: '1080p' } }, makeDeps({ rank: 1080 }));
  assert.equal(filterPass({}), null);
});