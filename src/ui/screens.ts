import { strokes } from './strokes.ts';

/** LYNGEN in single strokes. The Y is an inverted peak standing on its stem. */
export const WORDMARK = `<svg viewBox="0 0 420 74" role="img" aria-label="Lyngen" fill="none" stroke="#EAF2FF" stroke-width="4.2" stroke-linecap="square" stroke-linejoin="miter">
<path d="M4 6V66H36"/><path d="M66 6L90 40L99 27L105 34L122 6M90 40V66"/><path d="M152 66V6L192 66V6"/>
<path d="M264 15A29.5 30 0 1 0 266 56V38H247"/><path d="M334 6H299V66H334M299 35H329"/><path d="M364 66V6L404 66V6"/></svg>`;

export const KEYS = '<span><b>A D</b>carve</span><span><b>W</b>tuck</span><span><b>S</b>brake</span><span><b>Space</b>jump</span>';

export const PAUSE = `<h2>${strokes('Paused')}</h2>
<dl><dt>Carve</dt><dd>A D or arrows</dd><dt>Tuck</dt><dd>W</dd><dt>Brake</dt><dd>S</dd><dt>Jump</dt><dd>Space</dd>
<dt>Grab in the air</dt><dd>Hold Space</dd><dt>Spin off a big lip</dt><dd>Hold Space and a direction</dd><dt>Sound</dt><dd>M</dd><dt>Mountain</dt><dd data-seed></dd></dl>
<div class="row"><button type="button" data-do="resume">Resume<kbd>P</kbd></button><button type="button" data-do="restart">Restart<kbd>R</kbd></button><button type="button" data-do="new">New mountain<kbd>N</kbd></button></div>`;

export const FINISH = `<h2>${strokes('Down at the fjord')}</h2>
<p class="clock" data-r="time"></p>
<dl><dt>Lanterns</dt><dd data-r="lanterns"></dd><dt>Longest air</dt><dd data-r="longestAir"></dd><dt>Top speed</dt><dd data-r="topSpeed"></dd></dl>
<div class="row"><button type="button" data-do="restart">Again<kbd>R</kbd></button><button type="button" data-do="new">New mountain<kbd>N</kbd></button></div>`;
