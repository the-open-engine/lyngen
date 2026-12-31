export const CSS = /* css */ `
:root { color-scheme: dark; --halo: 0 0 2px rgb(7,17,43), 0 0 4px rgb(7,17,43), 0 0 7px rgba(7,17,43,.95), 0 0 9px rgba(7,17,43,.9), 0 0 11px rgba(7,17,43,.8), 0 1px 20px rgba(7,17,43,.6); }
html, body { margin: 0; height: 100%; overflow: hidden; background: #0a1533; }
#app { position: fixed; inset: 0; overflow: hidden; }
canvas.world { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; }
.ui { position: absolute; inset: 0; pointer-events: none; color: #eaf2ff; font-family: "Avenir Next", "Segoe UI", "Helvetica Neue", system-ui, sans-serif;
  font-weight: 400; font-size: 15px; line-height: 1.5; text-shadow: 0 0 2px rgb(6,14,34), 0 0 4px rgba(6,14,34,.9), 0 0 6px rgba(6,14,34,.7), 0 1px 12px rgba(6,14,34,.7); }
.ui > * { position: absolute; transition: opacity .45s ease; }
.off { opacity: 0 !important; visibility: hidden; transition: opacity .45s ease, visibility 0s .45s !important; }
.title { left: 7vw; top: 13vh; }
.title svg { display: block; width: min(420px, 60vw); height: auto; overflow: visible; filter: drop-shadow(0 1px 8px rgba(6,14,34,.55)); }
.title p { margin: 18px 0 0 2px; font-size: 19px; letter-spacing: .01em; }
.begin { left: 0; right: 0; bottom: 11vh; text-align: center; font-size: 17px; font-weight: 500; }
.keys { left: 7vw; bottom: 4vh; font-size: 13px; display: flex; flex-wrap: wrap; gap: 4px 22px; }
.keys { font-size: 14px; }
.keys b { font-weight: 600; color: #ffd29a; margin-right: 6px; }
@media (prefers-reduced-motion: reduce) { .draw path, .moment span { animation-duration: .01s; animation-delay: 0s; } }
.strokes { display: block; height: 1em; width: calc(1em * var(--w)); overflow: visible; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: square; stroke-linejoin: miter;
  filter: drop-shadow(0 0 1px rgba(6,14,34,.95)) drop-shadow(0 1px 6px rgba(6,14,34,.75)); }
.speed { left: 3.2vw; bottom: 3.4vh; font-size: 12px; display: flex; align-items: baseline; gap: 9px; }
.speed b { font-size: 48px; line-height: 0; margin-left: -3px; }
.speed b .strokes { margin-bottom: -.25em; stroke-width: 2; filter: none; }
.speed .strokes .night { stroke-width: 6; stroke-opacity: .78; filter: blur(1.1px); }
.speed span { font-weight: 500; -webkit-text-stroke: 2px rgba(7,17,43,.6); paint-order: stroke fill; text-shadow: var(--halo); }
.place { left: 0; right: 0; top: 17vh; display: flex; justify-content: center; font-size: 42px; }
.place .strokes { stroke-width: 1.9; filter: none; }
/* Lettering that crosses open snow carries its own night with it: the same strokes, wide and dark, set behind. */
.strokes .night { stroke: rgb(7,17,43); stroke-linecap: round; stroke-linejoin: round; }
.place .strokes .night { stroke-width: 6.4; stroke-opacity: .80; filter: blur(1.1px); }
.place.off { transition: opacity .9s ease, visibility 0s .9s !important; }
.draw path { stroke-dasharray: 1; stroke-dashoffset: 1; animation: draw .7s cubic-bezier(.3,.1,.2,1) forwards; animation-delay: calc(var(--i) * 45ms); }
@keyframes draw { to { stroke-dashoffset: 0; } }
@keyframes rise { from { transform: translateY(9px); opacity: 0; } }
.alt { right: 3.2vw; top: 31vh; width: 1px; height: 38vh; background: rgba(240,246,255,.9); box-shadow: 0 0 2px rgba(6,14,34,.95), 0 0 7px 1px rgba(6,14,34,.7); }
.alt i { position: absolute; left: -3px; width: 7px; height: 1px; background: rgba(234,242,255,.9); box-shadow: 0 0 3px rgba(6,14,34,.8); }
.alt i.lit { background: #ffb45e; height: 2px; width: 9px; left: -4px; }
.alt em { position: absolute; left: -3.5px; width: 8px; height: 8px; margin-top: -4px; border-radius: 50%; background: #eaf2ff; box-shadow: 0 0 6px rgba(6,14,34,.7); }
.alt span { position: absolute; right: 16px; transform: translateY(-50%); font-size: 14px; font-weight: 500;
  -webkit-text-stroke: 2px rgba(7,17,43,.6); paint-order: stroke fill; text-shadow: var(--halo); white-space: nowrap; font-variant-numeric: tabular-nums; }
.moment { left: 0; right: 0; bottom: 15vh; text-align: center; font-size: 23px; font-weight: 600; letter-spacing: .01em; }
.moment span { display: inline-block; -webkit-text-stroke: 2.5px rgba(7,17,43,.62); paint-order: stroke fill;
  text-shadow: var(--halo); animation: rise .28s cubic-bezier(.2,.7,.2,1); }
.screen { inset: 0; display: flex; flex-direction: column; justify-content: center; padding: 0 7vw; gap: 18px; }
.screen h2 { margin: 0 0 4px; font-size: 46px; font-weight: 400; line-height: 1; }
.screen h2 .strokes { max-width: 86vw; stroke-width: 1.3; }
.screen .clock { margin: 0; font-size: 92px; line-height: 1; }
.screen .clock .strokes { stroke-width: 1.05; }
.screen .clock.best { color: #ffb45e; }
.screen dl { display: grid; grid-template-columns: max-content max-content; gap: 5px 26px; margin: 0; }
.screen dt { opacity: .86; }
.screen dd { margin: 0; font-weight: 500; font-variant-numeric: tabular-nums; }
.screen dd.best { color: #ffb45e; }
.screen dd.best::after { content: " new best"; font-size: 13px; font-weight: 400; }
.screen .row { display: flex; gap: 10px; margin-left: -14px; }
.screen button { pointer-events: auto; font: inherit; font-size: 17px; font-weight: 500; color: #eaf2ff; background: transparent; border: 0; border-radius: 4px;
  padding: 9px 14px; cursor: pointer; text-shadow: inherit; }
.screen button:hover { color: #ffb45e; }
.screen button:focus-visible { outline: 2px solid #ffb45e; outline-offset: 0; }
.screen button kbd { font: inherit; font-size: 13px; font-weight: 400; opacity: .86; margin-left: 7px; }
.finish { justify-content: flex-start; padding-top: 11vh; }
@media (max-width: 640px) { .title { top: 9vh; } .keys { bottom: 3vh; } .begin { bottom: 17vh; } .screen h2 { font-size: 28px; } .screen .clock { font-size: 64px; } .place { font-size: 32px; } }
@media (prefers-reduced-motion: reduce) { .ui > *, .off { transition-duration: .01s !important; } }
`;
