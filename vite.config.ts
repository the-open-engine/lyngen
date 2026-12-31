import { defineConfig } from 'vite';
export default defineConfig({ base: './', optimizeDeps: { include: ['three', 'three/addons/utils/BufferGeometryUtils.js', 'three/addons/postprocessing/SMAAPass.js'] }, build: { target: 'es2022', sourcemap: false } });
