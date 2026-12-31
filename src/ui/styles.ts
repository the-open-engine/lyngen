import bold from './fonts/lyngen-bold.ttf?inline';
import regular from './fonts/lyngen-regular.ttf?inline';

/** Ink that hugs every letter, so type holds its contrast over lit snow and aurora alike. */
const INK = '0 0 1px rgba(5,12,30,.95), 0 0 3px rgba(5,12,30,.9), 0 1px 6px rgba(5,12,30,.8), 0 0 18px rgba(5,12,30,.55)';

/** Dusk that gathers with an eased falloff, so it never reads as a shape. */
const EASE = 'rgba(var(--ink),.78), rgba(var(--ink),.70) 22%, rgba(var(--ink),.50) 42%, rgba(var(--ink),.25) 62%, rgba(var(--ink),.08) 82%, transparent';

export const CSS = `
@font-face { font-family: Lyngen; font-weight: 400; font-display: block; src: url(${regular}) format("truetype"); }
@font-face { font-family: Lyngen; font-weight: 700; font-display: block; src: url(${bold}) format("truetype"); }
:root { color-scheme: dark; --mint: #7dffc8; --violet: #cfa6ff; --lamp: #ffc27a; --snow: #f6fbff; --ink: 5,12,30; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: #14264f; overflow: hidden; }
#app { position: fixed; inset: 0; user-select: none; -webkit-user-select: none; touch-action: none;
  font-family: Lyngen, system-ui, sans-serif; font-synthesis: none; color: var(--snow); letter-spacing: .035em; }
#app canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.ui { position: absolute; inset: 0; pointer-events: none; text-shadow: ${INK}; }
.ui [hidden] { display: none !important; }
.ui svg { overflow: visible; display: block; }

/* Playing: two dark corners carry the read-outs, everything else stays mountain. */
.hud { position: absolute; inset: 0; }
.hud::before { content: ""; position: absolute; inset: 0;
  background: radial-gradient(ellipse 560px 330px at 0 100%, ${EASE}), radial-gradient(ellipse 520px 330px at 100% 100%, ${EASE}), linear-gradient(0deg, rgba(var(--ink),.34), rgba(var(--ink),.12) 14%, transparent 30%); }
.speed { position: absolute; z-index: 1; left: 34px; bottom: 30px; }
.speed b { font-size: 80px; line-height: .7; letter-spacing: -.01em; margin-left: -.05em; }
.speed small { font-size: 16px; line-height: 1; margin-left: 9px; }
.flow { display: flex; align-items: center; gap: 13px; margin-bottom: 15px; }
.flow span { display: inline-block; font-weight: 700; font-size: 27px; line-height: .8; min-width: 1.15em; transform-origin: 0 50%; }
.flow span.up { animation: up .5s cubic-bezier(.2,1.6,.4,1); }
.flow div { display: flex; gap: 4px; transform: skewX(-24deg); transform-origin: 0 100%; }
.flow i { display: block; width: 27px; height: 7px; background: rgba(214,232,255,.26); box-shadow: 0 0 5px rgba(var(--ink),.8); }
.flow i::before { content: ""; display: block; height: 100%; background: var(--mint); transform: scaleX(var(--f, 0)); transform-origin: 0 50%; }
.flow i:nth-child(3)::before { background: #93f3dc; } .flow i:nth-child(4)::before { background: #b2d3f6; } .flow i:nth-child(5)::before { background: var(--violet); }
@keyframes up { 0% { transform: scale(1); color: var(--snow); } 30% { transform: scale(1.5); color: var(--mint); } 100% { transform: scale(1); } }
.descent { position: absolute; z-index: 1; right: 34px; bottom: 30px; width: 176px; }
.descent p { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 9px; font-size: 16px; line-height: 1; }
.descent p b { font-size: 22px; }
.descent path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
.descent .under { stroke: rgba(var(--ink),.7); stroke-width: 6; }
.descent .way { stroke: rgba(222,236,255,.55); stroke-width: 1.6; }
.descent .done { stroke: var(--mint); stroke-width: 2.6; }
.descent .gate { stroke: rgba(222,236,255,.7); stroke-width: 1.4; }
.descent circle { fill: var(--snow); stroke: rgba(var(--ink),.85); stroke-width: 2; }
.call { position: absolute; left: 0; right: 0; top: 15%; text-align: center; font-weight: 700; font-size: 34px; line-height: 1; white-space: nowrap; opacity: 0; text-shadow: 0 0 2px rgba(5,12,30,1), 0 0 5px rgba(5,12,30,.9), 0 0 12px rgba(5,12,30,.75), 0 0 34px rgba(5,12,30,.6); }
.call em { font-style: normal; font-weight: 700; font-size: .72em; margin-left: .7em; color: var(--mint); }
.call.big { font-size: 46px; }
.call.warm { color: #ffe0b8; } .call.warm em { color: var(--lamp); }
.call.rough { color: #ffd0b4; } .call.rough em { display: none; }
.call.on { animation: call 1.15s cubic-bezier(.16,1,.3,1) both; }
@keyframes call { 0% { opacity: 0; letter-spacing: .5em; transform: scale(1.12); } 22% { opacity: 1; letter-spacing: .05em; transform: none; } 78% { opacity: 1; letter-spacing: .05em; } 100% { opacity: 0; letter-spacing: .09em; } }

/* Screens: type set straight onto the landscape, with dusk gathered behind it. */
.screen { position: absolute; inset: 0; isolation: isolate; padding: 6.4vh 5vw; }
.screen::before { content: ""; position: absolute; inset: 0; z-index: -1; background: linear-gradient(90deg, rgba(var(--ink),.78), rgba(var(--ink),.52) 34%, transparent 66%); }
.title::before { background: linear-gradient(0deg, rgba(var(--ink),.80), rgba(var(--ink),.58) 17%, transparent 37%), radial-gradient(ellipse 62% 48% at 12% 8%, rgba(var(--ink),.66), transparent 100%); }
.screen h1 { margin: 0 0 0 -.055em; font-size: clamp(76px, 13.4vw, 210px); line-height: .74; padding: .06em 0; letter-spacing: .015em; font-weight: 700; }
.screen h1 span { display: inline-block; }
.first h1 span { animation: rise 1.1s cubic-bezier(.16,1,.3,1) both; animation-delay: calc(var(--i) * 55ms); }
@keyframes rise { from { opacity: 0; transform: translateY(.22em); } }
.screen h2 { margin: 0; font-weight: 700; font-size: clamp(48px, 6.4vw, 92px); line-height: .8; }
.screen h2 small { display: block; font-size: 24px; line-height: 1; margin-bottom: 18px; letter-spacing: .06em; }
.screen p { margin: 0; font-size: 19px; line-height: 1.45; }
.tag { margin-top: 20px !important; font-size: 21px !important; letter-spacing: .07em; }
.foot { position: absolute; left: 5vw; right: 5vw; bottom: 5.4vh; display: flex; justify-content: space-between; align-items: flex-end; gap: 40px; }
.go { font-weight: 700; font-size: 31px !important; line-height: 1 !important; margin-bottom: 20px !important; }
.keys { display: grid; grid-template-columns: repeat(4, max-content); gap: 9px 30px; font-size: 16px; line-height: 1.1; }
.keys.tall { grid-template-columns: max-content; gap: 13px; font-size: 19px; margin-top: 34px; }
kbd { font: inherit; font-weight: 700; color: var(--mint); margin-right: .55em; }
.keys.tall kbd { display: inline-block; min-width: 5.2em; margin: 0; }
.where { text-align: right; font-size: 16px; line-height: 1.5; white-space: nowrap; }
.where b { display: block; font-size: 22px; line-height: 1.25; }
.medal { color: var(--lamp); } .medal.aurora { color: var(--mint); } .medal.silver { color: #dfeaf6; } .medal.bronze { color: #f0b48c; }
.results::before { background: linear-gradient(90deg, rgba(var(--ink),.88), rgba(var(--ink),.70) 25%, rgba(var(--ink),.22) 46%, transparent 62%); }
.results p b { font-size: 1.12em; }
.results table { border-collapse: collapse; margin: 24px 0 30px; font-size: 19px; line-height: 1; }
.results td { padding: 7px 34px 7px 0; }
.results td + td { text-align: right; font-weight: 700; }
.results .stats { margin-top: 22px; }
.results .up { color: var(--mint); } .results .down { color: #ffcba4; }
@media (max-width: 900px) { .keys { grid-template-columns: repeat(2, max-content); } .where { display: none; } }
@media (prefers-reduced-motion: reduce) { .call.on { animation-timing-function: step-end; } .first h1 span, .flow span.up { animation: none; } }
`;
