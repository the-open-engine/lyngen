export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Wrap to (-PI, PI]. */
export const wrapPi = (a: number): number => {
  const w = a % (Math.PI * 2);
  return w > Math.PI ? w - Math.PI * 2 : w <= -Math.PI ? w + Math.PI * 2 : w;
};
export const lerpAngle = (a: number, b: number, t: number): number => a + wrapPi(b - a) * t;
/** Frame-rate independent blend factor for a first-order lag. */
export const damp = (dt: number, tau: number): number => 1 - Math.exp(-dt / tau);
export const DEG = Math.PI / 180;
