import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, formatSize } from '../dmm-keyless.js';

test('parses decimal GB sizes as numeric bytes', () => {
  assert.equal(parseSize('61.44 GB'), 61_440_000_000);
  assert.equal(parseSize('57.2 GB'), 57_200_000_000);
  assert.equal(parseSize('6.91 GB'), 6_910_000_000);
  assert.equal(parseSize('1.5 GB'), 1_500_000_000);
});

test('parses comma decimals and thousands separators', () => {
  assert.equal(parseSize('57,2 GB'), 57_200_000_000);
  assert.equal(parseSize('1,234.5 MB'), 1_234_500_000);
  assert.equal(parseSize('1.234,5 GB'), 1_234_500_000_000);
  assert.equal(parseSize('0,500 GB'), 500_000_000);
  assert.equal(parseSize('1,234 GB'), 1_234_000_000_000);
});

test('parses binary units separately from decimal units', () => {
  assert.equal(parseSize('2 GiB'), 2 * 1024 ** 3);
  assert.equal(parseSize('1.5 GiB'), Math.floor(1.5 * 1024 ** 3));
  assert.equal(parseSize('512 MiB'), 512 * 1024 ** 2);
});

test('returns 0 for missing or invalid sizes', () => {
  assert.equal(parseSize(''), 0);
  assert.equal(parseSize(null), 0);
  assert.equal(parseSize('not a size'), 0);
  assert.equal(parseSize('0 GB'), 0);
});

test('formats sizes with decimal units like DMM/Torrentio', () => {
  assert.equal(formatSize(61_440_000_000), '61.44 GB');
  assert.equal(formatSize(57_200_000_000), '57.2 GB');
  assert.equal(formatSize(6_910_000_000), '6.91 GB');
  assert.equal(formatSize(1_500_000_000), '1.5 GB');
  assert.equal(formatSize(109_240_000_000), '109.24 GB');
  assert.equal(formatSize(951_010_000), '951.01 MB');
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(0), '0 B');
});

test('round-trips the 61.44 GB example', () => {
  assert.equal(formatSize(parseSize('61.44 GB')), '61.44 GB');
});
