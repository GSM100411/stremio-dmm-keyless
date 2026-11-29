import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortItems } from '../sorting.js';

const items = [
  { id: 'small', sizeBytes: 1_000_000_000, seeders: 10 },
  { id: 'big', sizeBytes: 61_440_000_000, seeders: 5 },
  { id: 'medium', sizeBytes: 57_200_000_000, seeders: 20 }
];

test('size mode compares byte counts numerically, not as strings', () => {
  const sorted = sortItems(items, { mode: 'size' });
  assert.deepEqual(sorted.map((item) => item.id), ['big', 'medium', 'small']);
});

test('size mode is numeric even when a string-like number would sort wrong', () => {
  const sorted = sortItems(
    [
      { id: 'ten', sizeBytes: 10_000_000_000, seeders: 0 },
      { id: 'nine', sizeBytes: 9_000_000_000, seeders: 0 }
    ],
    { mode: 'size' }
  );
  assert.deepEqual(sorted.map((item) => item.id), ['ten', 'nine']);
});

test('cache-size puts cached streams first, then largest', () => {
  const cached = new Set(['small', 'medium']);
  const sorted = sortItems(items, { mode: 'cache-size', cached: (item) => cached.has(item.id) });
  assert.deepEqual(sorted.map((item) => item.id), ['medium', 'small', 'big']);
});

test('cache-resolution puts cached first, then resolution', () => {
  const cached = new Set(['small', 'big']);
  const rank = { small: 1080, big: 2160, medium: 2160 };
  const sorted = sortItems(items, {
    mode: 'cache-resolution',
    cached: (item) => cached.has(item.id),
    rank: (item) => rank[item.id]
  });
  assert.deepEqual(sorted.map((item) => item.id), ['big', 'small', 'medium']);
});

test('resolution-cache puts resolution first, then cache', () => {
  const cached = new Set(['medium']);
  const rank = { small: 1080, big: 2160, medium: 2160 };
  const sorted = sortItems(items, {
    mode: 'resolution-cache',
    cached: (item) => cached.has(item.id),
    rank: (item) => rank[item.id]
  });
  assert.deepEqual(sorted.map((item) => item.id), ['medium', 'big', 'small']);
});

test('unknown mode falls back to cache-seeders', () => {
  const sorted = sortItems(items, { mode: 'nope' });
  assert.deepEqual(sorted.map((item) => item.id), ['medium', 'small', 'big']);
});

test('cache-resolution-size: cached → resolution → size', () => {
  const cached = new Set(['small', 'medium']);
  const rank = { small: 1080, big: 2160, medium: 2160 };
  const sorted = sortItems(items, {
    mode: 'cache-resolution-size',
    cached: (item) => cached.has(item.id),
    rank: (item) => rank[item.id]
  });
  // medium (cached, 2160, 57.2GB) first, small (cached, 1080, 1GB) second, big (uncached, 2160, 61.44GB) third
  assert.deepEqual(sorted.map((item) => item.id), ['medium', 'small', 'big']);
});

test('cache-resolution-seeders: cached → resolution → seeders', () => {
  const cached = new Set(['small']);
  const rank = { small: 1080, big: 2160, medium: 2160 };
  const sorted = sortItems(items, {
    mode: 'cache-resolution-seeders',
    cached: (item) => cached.has(item.id),
    rank: (item) => rank[item.id]
  });
  // small (cached, 1080) first; then among uncached 2160: big (seeders 5) vs medium (seeders 20) → medium then big
  assert.deepEqual(sorted.map((item) => item.id), ['small', 'medium', 'big']);
});

test('resolution-cache-size: resolution → cached → size', () => {
  const cached = new Set(['medium']);
  const rank = { small: 1080, big: 2160, medium: 2160 };
  const sorted = sortItems(items, {
    mode: 'resolution-cache-size',
    cached: (item) => cached.has(item.id),
    rank: (item) => rank[item.id]
  });
  // 2160 resolution first: medium (cached, 57.2GB) then big (uncached, 61.44GB); then small (1080)
  assert.deepEqual(sorted.map((item) => item.id), ['medium', 'big', 'small']);
});
