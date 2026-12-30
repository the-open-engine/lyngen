import { GRID } from './heightfield';

/** Filled hollows slope at least this much toward their exit, comfortably steeper than ski friction. */
const FALL = 0.1;

/**
 * Drifted snow: fills closed hollows between the ribs so every point of the face has a way down.
 * Priority flood from the border of the skiable area; cells that already drain are left untouched.
 */
export function fillHollows(g: Float32Array): void {
  const { nx, step } = GRID, i0 = 60, i1 = 420, j0 = 121, j1 = 720;       // |x| <= 450, d 2.5..1500
  const W = i1 - i0 + 1, H = j1 - j0 + 1, N = W * H;
  const at = (c: number) => (j0 + ((c / W) | 0)) * nx + i0 + (c % W);
  const heap = new Int32Array(N + 1), prio = new Float32Array(N), seen = new Uint8Array(N);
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
  for (let i = 0; i < W; i++) { push(i, g[at(i)]); push((H - 1) * W + i, g[at((H - 1) * W + i)]); }
  for (let j = 1; j < H - 1; j++) { push(j * W, g[at(j * W)]); push(j * W + W - 1, g[at(j * W + W - 1)]); }
  while (size > 0) {
    const c = pop(), i = c % W, j = (c / W) | 0, h = prio[c];
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const a = i + di, b = j + dj, n = b * W + a;
      if (a < 0 || b < 0 || a >= W || b >= H || seen[n]) continue;
      const k = at(n), floor = h + FALL * step * (di && dj ? 1.414 : 1);
      if (g[k] < floor) g[k] = floor;
      push(n, g[k]);
    }
  }
}
