import { evictOldestIfFull } from '../../../common/cache/bounded-map';

describe('evictOldestIfFull', () => {
  it('drops only the oldest entry when the map is full', () => {
    const map = new Map([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    evictOldestIfFull(map, 3);
    expect([...map.keys()]).toEqual(['b', 'c']);
  });

  it('leaves a map below its cap untouched', () => {
    const map = new Map([['a', 1]]);
    evictOldestIfFull(map, 3);
    expect([...map.keys()]).toEqual(['a']);
  });
});
