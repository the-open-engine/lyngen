/** Filled hollows slope at least this much toward their exit, comfortably steeper than ski friction. */
const FALL = 0.1;

export interface GridSpec { nx: number; step: number }

interface MinHeap { push(c: number, p: number): void; pop(): number; empty(): boolean; prio: Float32Array; seen: Uint8Array }

function makeMinHeap(n: number): MinHeap {
  const heap = new Int32Array(n + 1), prio = new Float32Array(n), seen = new Uint8Array(n);
  let size = 0;
  const push = (c: number, p: number) => {
    prio[c] = p; seen[c] = 1;
    let i = ++size;
    while (i > 1 && prio[heap[i >> 1]] > p) { heap[i] = heap[i >> 1]; i >>= 1; }
    heap[i] = c;
  };
  const pop = (): number => {
    const top = heap[1], last = heap[size--], p = prio[last];
    let i = 1;
    for (let c = 2; c <= size; c = i * 2) {
      if (c < size && prio[heap[c + 1]] < prio[heap[c]]) c++;
      if (prio[heap[c]] >= p) break;
      heap[i] = heap[c]; i = c;
    }
    heap[i] = last;
    return top;
  };
  return { push, pop, empty: () => size === 0, prio, seen };
}

function seedBorders(g: Float32Array, q: MinHeap, W: number, H: number, at: (c: number) => number): void {
  for (let i = 0; i < W; i++) {
    q.push(i, g[at(i)]);
    q.push((H - 1) * W + i, g[at((H - 1) * W + i)]);
  }
  for (let j = 1; j < H - 1; j++) {
    q.push(j * W, g[at(j * W)]);
    q.push(j * W + W - 1, g[at(j * W + W - 1)]);
  }
}

const DIRS: readonly [number, number, number][] = [
  [-1, -1, 1.414], [0, -1, 1], [1, -1, 1.414],
  [-1, 0, 1], [1, 0, 1],
  [-1, 1, 1.414], [0, 1, 1], [1, 1, 1.414],
];

/**
 * Drifted snow: fills closed hollows between the ribs so every point of the face has a way down.
 * Priority flood from the border of the skiable area; cells that already drain are left untouched.
 */
export function fillHollows(g: Float32Array, grid: GridSpec): void {
  const { nx, step } = grid, i0 = 60, i1 = 420, j0 = 121, j1 = 720;
  const W = i1 - i0 + 1, H = j1 - j0 + 1;
  const at = (c: number) => (j0 + ((c / W) | 0)) * nx + i0 + (c % W);
  const q = makeMinHeap(W * H);
  seedBorders(g, q, W, H, at);
  while (!q.empty()) {
    const c = q.pop(), i = c % W, j = (c / W) | 0, h = q.prio[c];
    for (const [di, dj, mult] of DIRS) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= W || b >= H) continue;
      const n = b * W + a;
      if (q.seen[n]) continue;
      const k = at(n), floor = h + FALL * step * mult;
      if (g[k] < floor) g[k] = floor;
      q.push(n, g[k]);
    }
  }
}
