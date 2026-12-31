export const CSS = /* css */ `
:root { color-scheme: dark; }
html, body { margin: 0; height: 100%; overflow: hidden; background: #0a1533; }
#app { position: fixed; inset: 0; overflow: hidden; }
canvas.world { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; }
.ui { position: absolute; inset: 0; pointer-events: none; color: #eaf2ff; font-family: "Avenir Next", "Segoe UI", "Helvetica Neue", system-ui, sans-serif;
  font-weight: 400; font-size: 15px; line-height: 1.5; text-shadow: 0 0 2px rgba(6,14,34,.75), 0 1px 10px rgba(6,14,34,.6); }
.ui > * { position: absolute; transition: opacity .45s ease; }
.off { opacity: 0 !important; visibility: hidden; transition: opacity .45s ease, visibility 0s .45s !important; }
.title { left: 7vw; top: 13vh; }
.title svg { display: block; width: min(420px, 60vw); height: auto; overflow: visible; filter: drop-shadow(0 1px 8px rgba(6,14,34,.55)); }
.title p { margin: 18px 0 0 2px; font-size: 19px; letter-spacing: .01em; }
.begin { left: 0; right: 0; bottom: 11vh; text-align: center; font-size: 17px; font-weight: 500; }
.keys { left: 7vw; bottom: 4vh; font-size: 13px; display: flex; flex-wrap: wrap; gap: 4px 22px; }
.keys b { font-weight: 500; color: #ffc27a; margin-right: 6px; }
.speed { left: 3.2vw; bottom: 4vh; font-size: 12px; }
.speed b { font-size: 34px; font-weight: 500; font-variant-numeric: tabular-nums; line-height: 1; margin-right: 6px; }
.alt { right: 3.2vw; top: 31vh; width: 1px; height: 38vh; background: rgba(234,242,255,.55); }
.alt i { position: absolute; left: -3px; width: 7px; height: 1px; background: rgba(234,242,255,.8); }
.alt i.lit { background: #ffb45e; height: 2px; width: 9px; left: -4px; }
.alt em { position: absolute; left: -3.5px; width: 8px; height: 8px; margin-top: -4px; border-radius: 50%; background: #eaf2ff; box-shadow: 0 0 6px rgba(6,14,34,.7); }
.alt span { position: absolute; right: 16px; transform: translateY(-50%); font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.moment { left: 0; right: 0; bottom: 20vh; text-align: center; font-size: 21px; font-weight: 500; }
.screen { inset: 0; display: flex; flex-direction: column; justify-content: center; padding: 0 7vw; gap: 18px; }
.screen h2 { margin: 0; font-size: 40px; font-weight: 400; line-height: 1.1; }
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
@media (max-width: 640px) { .title { top: 9vh; } .keys { bottom: 3vh; } .begin { bottom: 17vh; } .screen h2 { font-size: 32px; } }
@media (prefers-reduced-motion: reduce) { .ui > *, .off { transition-duration: .01s !important; } }
`;
