const MODES = new Set([
  'cache-resolution-size',
  'cache-resolution-seeders',
  'cache-resolution',
  'cache-seeders',
  'cache-size',
  'resolution-cache-size',
  'resolution-cache',
  'seeders',
  'size'
]);

export function sortItems(items, { mode = 'cache-seeders', cached = () => false, rank = () => 0 } = {}) {
  const selected = MODES.has(mode) ? mode : 'cache-seeders';
  const isCached = (item) => (cached(item) ? 1 : 0);
  const resolution = (item) => Number(rank(item)) || 0;
  const seeders = (item) => Number(item.seeders) || 0;
  const size = (item) => Number(item.sizeBytes) || 0;

  return [...items].sort((a, b) => {
    switch (selected) {
      case 'cache-resolution-size':
        return isCached(b) - isCached(a)
          || resolution(b) - resolution(a)
          || size(b) - size(a)
          || seeders(b) - seeders(a);
      case 'cache-resolution-seeders':
        return isCached(b) - isCached(a)
          || resolution(b) - resolution(a)
          || seeders(b) - seeders(a)
          || size(b) - size(a);
      case 'cache-resolution':
        return isCached(b) - isCached(a)
          || resolution(b) - resolution(a)
          || seeders(b) - seeders(a)
          || size(b) - size(a);
      case 'cache-size':
        return isCached(b) - isCached(a)
          || size(b) - size(a)
          || seeders(b) - seeders(a);
      case 'resolution-cache-size':
        return resolution(b) - resolution(a)
          || isCached(b) - isCached(a)
          || size(b) - size(a)
          || seeders(b) - seeders(a);
      case 'resolution-cache':
        return resolution(b) - resolution(a)
          || isCached(b) - isCached(a)
          || seeders(b) - seeders(a)
          || size(b) - size(a);
      case 'seeders':
        return seeders(b) - seeders(a) || size(b) - size(a);
      case 'size':
        return size(b) - size(a) || seeders(b) - seeders(a);
      case 'cache-seeders':
      default:
        return isCached(b) - isCached(a)
          || seeders(b) - seeders(a)
          || size(b) - size(a);
    }
  });
}
