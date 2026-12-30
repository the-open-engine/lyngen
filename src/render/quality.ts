import type { WebGLRenderer } from 'three';

export interface Quality {
  /** True when no GPU is present and every pixel is shaded on the CPU. */
  software: boolean;
  anisotropy: number;
  /** Multisamples for the scene while the run is moving, and while the picture is composed (title, showcase, arrival). */
  live: number; still: number;
  /** Lowest render scale the frame-time governor may reach while the run is moving. */
  floor: number;
  /** The aurora panorama is redrawn every n-th frame. */
  aurora: number;
}

/** Everything is on for a real GPU. A software rasteriser trades edge samples for frame rate, but only in motion. */
export function pickQuality(gl: WebGLRenderer): Quality {
  const ctx = gl.getContext();
  let name = String(ctx.getParameter(ctx.RENDERER));
  if (/webkit/i.test(name)) { const ext = ctx.getExtension('WEBGL_debug_renderer_info'); if (ext) name = String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL)); }
  const software = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name), max = gl.capabilities.getMaxAnisotropy();
  return software ? { software, anisotropy: Math.min(2, max), live: 0, still: 4, floor: 0.8, aurora: 4 } : { software, anisotropy: Math.min(8, max), live: 4, still: 4, floor: 1, aurora: 2 };
}
