export const CSS = `
:root { color-scheme: dark; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: #14264f; overflow: hidden; }
#app { position: fixed; inset: 0; user-select: none; -webkit-user-select: none; touch-action: none;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  color: #fff; font-variant-numeric: tabular-nums; }
#app canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.ui { position: absolute; inset: 0; pointer-events: none; text-shadow: 0 1px 3px rgba(5,14,32,.75), 0 0 14px rgba(5,14,32,.4); }
.ui [hidden] { display: none !important; }
.hud { position: absolute; inset: 0; transition: opacity .25s; }
.speed { position: absolute; left: 32px; bottom: 26px; display: flex; align-items: flex-end; gap: 16px; }
.speed b { font-size: 58px; line-height: .82; font-weight: 600; letter-spacing: -.02em; min-width: 104px; text-align: right; }
.speed small { font-size: 14px; opacity: .85; margin-left: -8px; }
.flow { width: 132px; padding-bottom: 1px; }
.flow span { display: block; font-size: 20px; font-weight: 600; margin-bottom: 6px; transform-origin: left bottom; }
.bar { height: 3px; background: rgba(255,255,255,.28); }
.bar i { display: block; height: 100%; width: 100%; background: #62f0b0; transform-origin: left; transform: scaleX(0); }
.alt { position: absolute; right: 30px; top: 22%; height: 56%; width: 2px; background: rgba(255,255,255,.34); }
.alt i { position: absolute; right: -4px; top: 0; width: 12px; height: 2px; background: #fff; }
.alt em { position: absolute; right: 18px; top: 0; font-style: normal; font-size: 14px; transform: translateY(-50%); white-space: nowrap; }
.call { position: absolute; left: 0; right: 0; bottom: 21%; text-align: center; font-size: 25px; font-weight: 600; letter-spacing: .03em; opacity: 0; }
.call.on { animation: call .95s ease-out both; }
.call.rough { color: #ffd2b0; }
@keyframes call { 0% { opacity: 0; transform: translateY(8px) scale(.94); } 12% { opacity: 1; transform: none; } 72% { opacity: 1; } 100% { opacity: 0; transform: translateY(-6px); } }
.screen { position: absolute; left: 5vw; top: 7vh; max-width: 760px; }
.title { bottom: 6vh; }
.title div { position: absolute; bottom: 0; left: 0; width: max-content; max-width: 88vw; }
.screen h1 { margin: 0 0 6px -4px; font-size: clamp(56px, 9vw, 124px); font-weight: 700; letter-spacing: .01em; line-height: .95; }
.screen h2 { margin: 0 0 12px; font-size: 44px; font-weight: 650; }
.screen p { margin: 8px 0 0; font-size: 18px; line-height: 1.5; }
.screen .keys { font-size: 15px; opacity: .92; }
.screen kbd { font: inherit; font-weight: 650; }
.go { font-size: 22px !important; font-weight: 600; }
.results table { border-collapse: collapse; margin-top: 14px; font-size: 16px; }
.results td { padding: 3px 26px 3px 0; }
.results td + td { text-align: right; }
.up { color: #8df5c4; } .down { color: #ffc9a3; }
@media (prefers-reduced-motion: reduce) { .call.on { animation-timing-function: step-end; } }
`;
