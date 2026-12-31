import { installDebugApi } from './core/DebugApi.ts';
import { Game } from './core/Game.ts';

const app = document.getElementById('app');
if (!app) throw new Error('Missing #app container');

try {
  const game = new Game(app);
  installDebugApi(game);
  import.meta.hot?.dispose(() => game.dispose());
} catch (err) {
  app.textContent = 'LYNGEN needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload.';
  throw err;
}
