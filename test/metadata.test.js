import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectLanguages, detectSubtitles } from '../metadata.js';

function has(languages, code) {
  return languages.includes(code);
}

test('detects "subs" and "sub" markers', () => {
  assert.equal(detectSubtitles('The.Shawshank.Redemption.1994.1080p.opus.subs-Dust').present, true);
  assert.equal(detectSubtitles('Movie 2019 1080p BluRay sub').present, true);
  assert.equal(detectSubtitles('Movie 2019 1080p BluRay SUBTITLES').present, true);
});

test('detects "subbed", "softsub" and "hardsub"', () => {
  assert.equal(detectSubtitles('Movie.2020.1080p.WEB-DL.SUBBED.x264').present, true);
  assert.equal(detectSubtitles('Show.S01.1080p.softsub').present, true);
  assert.equal(detectSubtitles('Show.S01.1080p.hardsub').present, true);
});

test('detects MULTI as a subtitle indicator', () => {
  const result = detectSubtitles('Movie.2021.1080p.BluRay.MULTI.x265');
  assert.equal(result.present, true);
  assert.ok(has(result.languages, 'MULTI'));
});

test('extracts languages from "Sub (Rus Eng)"', () => {
  const result = detectSubtitles('Movie [1994] Original (Eng) + Sub (Rus Eng)');
  assert.equal(result.present, true);
  assert.ok(has(result.languages, 'EN'));
  assert.ok(has(result.languages, 'RUS'));
});

test('extracts language codes glued to sub markers', () => {
  const eng = detectSubtitles('Movie.2021.1080p.ENG.SUBS.x264-GRP');
  assert.ok(has(eng.languages, 'EN'));

  const fr = detectSubtitles('Movie.2023.1080p.FRsub');
  assert.ok(has(fr.languages, 'FR'));

  const ru = detectSubtitles('Movie.2023.1080p.Rus-Sub');
  assert.ok(has(ru.languages, 'RUS'));
});

test('detects ESub/ESUBS and language-suffixed SUB tags', () => {
  const esub = detectSubtitles('Movie 1994 1080p BluRay Hindi English ESub - SP3LL');
  assert.equal(esub.present, true);
  assert.ok(has(esub.languages, 'EN'));

  const esubs = detectSubtitles('Movie 1994 1080p BluRay [Dual Audio] [ENG HINDI] ESubs');
  assert.equal(esubs.present, true);

  const subpl = detectSubtitles('Movie 1994 1080p BluRay x264 PROAC DTS SUBPL');
  assert.equal(subpl.present, true);
  assert.ok(has(subpl.languages, 'PL'));

  const subita = detectSubtitles('Movie 1994 1080p BluRay ITA ENG AC3 5.1 SUB ITA');
  assert.ok(has(subita.languages, 'IT'));
});

test('extracts bracketed/parenthesised language tags', () => {
  const result = detectSubtitles('Movie 2022 [Rus Eng] Subs 1080p');
  assert.ok(has(result.languages, 'RUS'));
  assert.ok(has(result.languages, 'EN'));

  const bracket = detectSubtitles('Movie 2022 [ENG] 1080p SUBS');
  assert.ok(has(bracket.languages, 'EN'));
});

test('VOSTFR implies French subtitles', () => {
  const result = detectSubtitles('Movie.2017.1080p.BluRay.VOSTFR');
  assert.equal(result.present, true);
  assert.ok(has(result.languages, 'FR'));
});

test('does not flag releases without subtitle markers', () => {
  assert.equal(detectSubtitles('Movie.1994.2160p.BluRay.x265.DTS-HD.MA.5.1').present, false);
  assert.equal(detectSubtitles('The Shawshank Redemption 1994 2160p BluRay').present, false);
});

test('detectLanguages still recognises full names and codes', () => {
  assert.ok(has(detectLanguages('French English Russian'), 'FR'));
  assert.ok(has(detectLanguages('French English Russian'), 'EN'));
  assert.ok(has(detectLanguages('French English Russian'), 'RUS'));
  assert.ok(has(detectLanguages('ITA ENG SPA POL'), 'IT'));
  assert.ok(has(detectLanguages('ITA ENG SPA POL'), 'EN'));
  assert.ok(has(detectLanguages('ITA ENG SPA POL'), 'ESP'));
  assert.ok(has(detectLanguages('ITA ENG SPA POL'), 'PL'));
});
