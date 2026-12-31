import './ui/style.css';
import { Game } from './game/game.ts';
import { fatal } from './ui/hud.ts';

const app = document.getElementById('app')!;

async function boot() {
  const manual = new URLSearchParams(location.search).has('capture');
  let game: Game;
  try {
    game = new Game(app);
  } catch (e) {
    console.error(e);
    fatal(app, 'LYNGEN needs WebGL 2, which this browser could not start.<br>Turn on hardware acceleration, or try a current version of Chrome, Edge, Firefox or Safari.');
    return;
  }
  try {
    await game.load();
  } catch (e) {
    console.error(e);
    fatal(app, 'The mountain failed to load. Reload the page to try again.');
    return;
  }
  // `?capture` hands the clock to tools/capture.mjs for deterministic stills and playtests.
  if (manual || new URLSearchParams(location.search).has('debug')) (window as unknown as { lyngen: Game }).lyngen = game;
  if (manual) return;
  let last = performance.now();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    // The first rAF timestamp can predate our own clock.
    const ms = Math.max(0, now - last);
    last = now;
    game.adapt(ms);
    game.update(Math.min(ms / 1000, 0.1));
    game.render();
  };
  requestAnimationFrame(loop);
}
void boot();
