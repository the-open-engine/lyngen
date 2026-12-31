import { installDebug } from './core/debug.ts';
import { Game } from './core/Game.ts';

const host = document.getElementById('app');
if (host) {
  const game = new Game(host);
  installDebug(game);
  game.run();
  if (import.meta.env.DEV) (window as unknown as { __game?: Game }).__game = game;
  import.meta.hot?.dispose(() => game.stop());
}
