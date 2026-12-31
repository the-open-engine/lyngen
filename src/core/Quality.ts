export type Tier = 'flagship' | 'software';

export interface QualitySettings {
  tier: Tier;
  /** Multiplier on CSS pixels. */
  pixelRatio: number;
  /** Scene resolution relative to the canvas while playing on a software rasteriser. */
  scale: number;
  shadowSize: number;
  particles: number;
  antialias: boolean;
}

const SOFTWARE = /swiftshader|llvmpipe|software|basic render/i;
const MAX_PIXELS = 2560 * 1440;

/** Asks a throwaway context, because antialiasing must be chosen before the real one exists. */
function rendererName(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return '';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}

export function detectQuality(): QualitySettings {
  const forced = new URLSearchParams(location.search).get('quality');
  const tier: Tier = forced === 'flagship' || forced === 'software' ? forced : SOFTWARE.test(rendererName()) ? 'software' : 'flagship';
  return tier === 'flagship'
    ? { tier, pixelRatio: Math.min(2, window.devicePixelRatio || 1), scale: 1, shadowSize: 2048, particles: 5200, antialias: true }
    : { tier, pixelRatio: 1, scale: 0.54, shadowSize: 1024, particles: 3000, antialias: false };
}

/** Keeps the drawing buffer under 2560 x 1440 pixels. */
export function capRatio(ratio: number, w: number, h: number): number {
  return Math.min(ratio, Math.sqrt(MAX_PIXELS / Math.max(1, w * h)));
}
