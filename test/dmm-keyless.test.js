import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADDONS,
  buildStreamUrl,
  buildStreamRequests,
  mergeItems,
  parseStreamsDetailed
} from '../dmm-keyless.js';

const HASH_A = 'a'.repeat(40);

test('buildStreamUrl supports provider-configured and plain endpoints', () => {
  assert.equal(
    buildStreamUrl('https://torrentio.strem.fun', 'tt0111161', 'movie', null, null, true),
    'https://torrentio.strem.fun/realdebrid=real-debrid-key/stream/movie/tt0111161.json'
  );
  assert.equal(
    buildStreamUrl('https://torrentio.strem.fun', 'tt0111161', 'movie', null, null, false),
    'https://torrentio.strem.fun/stream/movie/tt0111161.json'
  );
  assert.equal(
    buildStreamUrl('https://addon.peerflix.mov', 'tt0944947', 'series', 1, 2, false),
    'https://addon.peerflix.mov/stream/series/tt0944947:1:2.json'
  );
});

test('buildStreamRequests queries both cached and full catalog for DMM addons', () => {
  const torrentio = ADDONS.find((addon) => addon.name === 'Torrentio');
  const requests = buildStreamRequests(torrentio, 'tt0111161', 'movie', null, null);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests.map((request) => request.configured), [true, false]);
  assert.match(requests[0].url, /\/realdebrid=real-debrid-key\//);
  assert.doesNotMatch(requests[1].url, /realdebrid=/);
});

test('buildStreamRequests uses a single plain request for addons without provider config', () => {
  const torrentsDb = ADDONS.find((addon) => addon.name === 'TorrentsDB');
  const requests = buildStreamRequests(torrentsDb, 'tt0111161', 'movie', null, null);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].configured, false);
  assert.equal(requests[0].url, 'https://torrentsdb.com/stream/movie/tt0111161.json');
});

test('parseStreamsDetailed keeps infoHash/fileIdx streams from TorrentsDB', () => {
  const body = JSON.stringify({
    streams: [{
      name: 'TorrentsDB\n2160p',
      title: 'The Shawshank Redemption 1994 2160p BluRay\n👤 100 💾 6.91 GB ⚙️ YTS',
      infoHash: HASH_A.toUpperCase(),
      fileIdx: 0,
      behaviorHints: { filename: 'The.Shawshank.Redemption.1994.2160p.mkv' }
    }]
  });
  const { items, stats } = parseStreamsDetailed(body, { id: 'dmm', name: 'DMM' }, 'tt0111161', true, false, null);
  assert.equal(stats.total, 1);
  assert.equal(stats.kept, 1);
  assert.equal(items.length, 1);
  assert.equal(items[0].infoHash, HASH_A);
  assert.equal(items[0].fileIdx, 0);
  assert.equal(items[0].freeCached, false);
});

test('mergeItems preserves the free-addon cache signal from the configured request', () => {
  const plain = {
    id: HASH_A,
    infoHash: HASH_A,
    seeders: 10,
    sizeBytes: 100,
    formattedSize: '100 B',
    filename: 'Movie.mkv',
    freeCached: false,
    freeCachedService: null,
    cachedBy: [],
    cacheCheckedBy: []
  };
  const configured = {
    ...plain,
    seeders: 5,
    freeCached: true,
    freeCachedService: 'realdebrid',
    cachedBy: ['realdebrid'],
    cacheCheckedBy: ['realdebrid']
  };
  const [merged] = mergeItems([plain, configured]);
  assert.equal(merged.freeCached, true);
  assert.equal(merged.freeCachedService, 'realdebrid');
  assert.equal(merged.seeders, 10);
  assert.deepEqual(merged.cachedBy, ['realdebrid']);
});

test('mergeItems keeps distinct file variants of the same torrent', () => {
  const base = {
    infoHash: HASH_A,
    seeders: 1,
    sizeBytes: 10,
    formattedSize: '10 B',
    freeCached: false,
    cachedBy: [],
    cacheCheckedBy: []
  };
  const first = { ...base, id: `${HASH_A}|S01E01.mkv`, filename: 'S01E01.mkv' };
  const second = { ...base, id: `${HASH_A}|S01E02.mkv`, filename: 'S01E02.mkv' };
  const merged = mergeItems([first, second]);
  assert.equal(merged.length, 2);
});
