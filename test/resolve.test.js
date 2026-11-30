import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveDebridStream,
  supportsResolve,
  __resetResolveCacheForTests,
  __resolveStateForTests,
  __setResolverForTests
} from '../resolve.js';

const HASH = 'a'.repeat(40);

function makeArgs(overrides = {}) {
  return {
    serviceId: 'realdebrid',
    apiKey: 'test-api-key',
    infoHash: HASH,
    fileIdx: 0,
    filename: 'movie.mkv',
    timeoutMs: 5000,
    ...overrides
  };
}

test('supportsResolve knows the supported debrid services', () => {
  assert.equal(supportsResolve('realdebrid'), true);
  assert.equal(supportsResolve('alldebrid'), true);
  assert.equal(supportsResolve('torbox'), true);
  assert.equal(supportsResolve('unknown'), false);
});

test('rejects invalid input without leaving in-flight state', async () => {
  __resetResolveCacheForTests();
  await assert.rejects(resolveDebridStream(makeArgs({ serviceId: 'unknown' })), /Unsupported debrid service/);
  await assert.rejects(resolveDebridStream(makeArgs({ apiKey: '' })), /Missing debrid API key/);
  await assert.rejects(resolveDebridStream(makeArgs({ infoHash: 'nope' })), /Invalid infoHash/);
  assert.deepEqual(__resolveStateForTests(), { cached: 0, inFlight: 0 });
});

test('deduplicates concurrent resolutions and cleans the in-flight map on success', async () => {
  __resetResolveCacheForTests();
  let calls = 0;
  const original = __setResolverForTests('realdebrid', async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return 'https://download.example/file.mkv';
  });

  try {
    const args = makeArgs();
    const first = resolveDebridStream(args);
    const second = resolveDebridStream(args);
    assert.equal(__resolveStateForTests().inFlight, 1);
    const [urlA, urlB] = await Promise.all([first, second]);
    assert.equal(urlA, urlB);
    assert.equal(calls, 1);
    assert.deepEqual(__resolveStateForTests(), { cached: 1, inFlight: 0 });

    // A later call is served from the positive cache.
    const cachedUrl = await resolveDebridStream(args);
    assert.equal(cachedUrl, urlA);
    assert.equal(calls, 1);
  } finally {
    __setResolverForTests('realdebrid', original);
    __resetResolveCacheForTests();
  }
});

test('cleans the in-flight map when resolution fails', async () => {
  __resetResolveCacheForTests();
  const original = __setResolverForTests('realdebrid', async () => {
    throw new Error('boom');
  });

  try {
    const args = makeArgs();
    const first = resolveDebridStream(args);
    const second = resolveDebridStream(args);
    assert.equal(__resolveStateForTests().inFlight, 1);
    await assert.rejects(first, /boom/);
    await assert.rejects(second, /boom/);
    assert.deepEqual(__resolveStateForTests(), { cached: 0, inFlight: 0 });
  } finally {
    __setResolverForTests('realdebrid', original);
    __resetResolveCacheForTests();
  }
});

test('retries a 429 at most once and fails fast on 451', async () => {
  __resetResolveCacheForTests();
  let rateLimitedCalls = 0;
  const rateLimited = __setResolverForTests('realdebrid', async () => {
    rateLimitedCalls += 1;
    throw new Error('Real-Debrid rate limited (429)');
  });

  try {
    await assert.rejects(resolveDebridStream(makeArgs()), /429/);
    assert.equal(rateLimitedCalls, 2);
    assert.deepEqual(__resolveStateForTests(), { cached: 0, inFlight: 0 });
  } finally {
    __setResolverForTests('realdebrid', rateLimited);
  }

  let legalCalls = 0;
  const legal = __setResolverForTests('realdebrid', async () => {
    legalCalls += 1;
    throw new Error('Real-Debrid unavailable for legal reasons (451)');
  });

  try {
    await assert.rejects(resolveDebridStream(makeArgs()), /451/);
    assert.equal(legalCalls, 1);
    assert.deepEqual(__resolveStateForTests(), { cached: 0, inFlight: 0 });
  } finally {
    __setResolverForTests('realdebrid', legal);
    __resetResolveCacheForTests();
  }
});
