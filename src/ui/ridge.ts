import { makeFarProfile } from '../terrain/skyline';
import { makeMountain } from '../terrain/mountain';

const cache = new Map<string, [number, number][]>();

/** The skyline a seed will show, as a line in a w x h box: the peak you are about to ski, before you ski it. */
export function ridgeLine(seed: string, w: number, h: number): [number, number][] {
  let raw = cache.get(seed);
  if (!raw) {
    raw = makeFarProfile(makeMountain(seed));
    if (cache.size > 24) cache.clear();
    cache.set(seed, raw);
  }
  return raw.map(([x, y]) => [x * w, h - 1 - y * (h - 2)]);
}
