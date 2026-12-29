import { installDebugApi } from './core/debugApi';
import { DEFAULT_SEED, Game } from './core/game';

const host = document.getElementById('app');
if (host) {
  const game = new Game(host, new URLSearchParams(location.search).get('seed') ?? DEFAULT_SEED);
  installDebugApi(game);
  // Hot reload replaces the whole game; release the old one first.
  import.meta.hot?.dispose(() => game.dispose());
}
