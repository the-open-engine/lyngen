import { clamp, lerp, sat, smooth } from '../core/math.ts';

export interface AudioFrame {
  speed: number; grounded: boolean; airTime: number; edge: number; slip: number; brake: number; load: number;
  powder: number; rock: number; steer: number; altitude: number; shelter: number; shore: number; fire: number; flow: number; tumbling: boolean;
  /** 0 title / paused .. 1 riding */
  active: number;
}

const NOTES = [146.83, 174.61, 196.0, 220.0, 261.63, 293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46];
const CHORDS = [[73.42, 110.0, 146.83, 220.0, 329.63], [87.31, 130.81, 174.61, 220.0, 261.63], [65.41, 98.0, 146.83, 196.0, 329.63], [55.0, 110.0, 164.81, 196.0, 261.63]];

interface Loop { gain: GainNode; f: BiquadFilterNode; pan?: StereoPannerNode }

/** Everything you hear is synthesised live from the physics: no samples. */
export class GameAudio {
  ctx: AudioContext | null = null;
  muted = false;
  private master!: GainNode; private dry!: GainNode; private wet!: ConvolverNode;
  private white!: AudioBuffer; private pink!: AudioBuffer; private brown!: AudioBuffer;
  private windLow!: Loop; private windMid!: Loop; private whistle!: Loop;
  private powder!: Loop; private carve!: Loop; private scrape!: Loop; private chatterDepth!: GainNode; private chatterOsc!: OscillatorNode;
  private water!: Loop; private lap!: Loop;
  private pad: { osc: OscillatorNode[]; gain: GainNode }[] = [];
  private padBus!: GainNode; private padFilter!: BiquadFilterNode;
  private chord = 0; private chordAt = 0; private gust = 0; private gustGoal = 0; private gustAt = 0; private crackleAt = 0; private lapAt = 0; private step = 0;

  /** Must be called from a user gesture. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const c = (this.ctx = new Ctor());
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3.5; comp.attack.value = 0.006; comp.release.value = 0.22;
    this.master.connect(comp).connect(c.destination);
    this.dry = c.createGain();
    this.dry.connect(this.master);
    this.wet = c.createConvolver();
    this.wet.buffer = this.impulse(3.6);
    const wg = c.createGain();
    wg.gain.value = 0.55;
    this.wet.connect(wg).connect(this.master);

    this.white = this.noise(2.7, 'white'); this.pink = this.noise(5.3, 'pink'); this.brown = this.noise(6.1, 'brown');
    this.windLow = this.loop(this.brown, 'lowpass', 260, 0.5);
    this.windMid = this.loop(this.pink, 'bandpass', 520, 0.7, true);
    this.whistle = this.loop(this.white, 'bandpass', 1250, 14, true);
    this.powder = this.loop(this.pink, 'lowpass', 1100, 0.4, true);
    this.carve = this.loop(this.white, 'bandpass', 3400, 0.8, true);
    // Hardpack chatter: scrape noise amplitude-modulated at ski-vibration rates.
    this.scrape = this.loop(this.white, 'bandpass', 1300, 1.3, true);
    this.chatterOsc = c.createOscillator();
    this.chatterOsc.type = 'triangle';
    this.chatterOsc.frequency.value = 31;
    this.chatterDepth = c.createGain();
    this.chatterDepth.gain.value = 0;
    this.chatterOsc.connect(this.chatterDepth).connect(this.scrape.gain.gain);
    this.chatterOsc.start();
    this.water = this.loop(this.brown, 'lowpass', 420, 0.3);
    this.lap = this.loop(this.pink, 'bandpass', 900, 0.6, true);

    // Aurora pad: slow open voicings that bloom with flow.
    this.padBus = c.createGain();
    this.padBus.gain.value = 0;
    this.padFilter = c.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 700;
    this.padBus.connect(this.padFilter);
    this.padFilter.connect(this.wet);
    const pd = c.createGain();
    pd.gain.value = 0.35;
    this.padFilter.connect(pd).connect(this.dry);
    CHORDS[0].forEach((f, i) => {
      const g = c.createGain();
      g.gain.value = 0.15 / (1 + i * 0.32);
      const osc = [-4, 4].map((det, k) => {
        const o = c.createOscillator();
        o.type = k ? 'triangle' : 'sine';
        o.frequency.value = f;
        o.detune.value = det + (i - 2);
        o.connect(g);
        o.start();
        return o;
      });
      g.connect(this.padBus);
      this.pad.push({ osc, gain: g });
    });
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  private noise(sec: number, kind: 'white' | 'pink' | 'brown'): AudioBuffer {
    const c = this.ctx!;
    const n = Math.floor(sec * c.sampleRate);
    const fade = Math.floor(c.sampleRate * 0.25);
    const raw = new Float32Array(n + fade);
    let b0 = 0, b1 = 0, b2 = 0, br = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') raw[i] = w * 0.6;
      else if (kind === 'pink') {
        b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
        raw[i] = (b0 + b1 + b2 + w * 0.1848) * 0.16;
      } else { br = (br + 0.02 * w) / 1.02; raw[i] = br * 3.4; }
    }
    // Crossfade the tail into the head so loops never click.
    const buf = c.createBuffer(1, n, c.sampleRate);
    const o = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const t = i < fade ? i / fade : 1;
      o[i] = raw[i] * Math.sqrt(t) + (i < fade ? raw[n + i] * Math.sqrt(1 - t) : 0);
    }
    return buf;
  }

  private impulse(sec: number): AudioBuffer {
    const c = this.ctx!;
    const n = Math.floor(sec * c.sampleRate);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // Late slap from the far wall of the valley.
        const slap = Math.exp(-Math.pow((t - 0.17 - ch * 0.02) * 60, 2)) * 0.7;
        const k = lerp(0.55, 0.06, t);
        lp += k * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * (Math.pow(1 - t, 3.2) + slap) * 0.9;
      }
    }
    return b;
  }

  private loop(buf: AudioBuffer, type: BiquadFilterType, freq: number, q: number, pan = false): Loop {
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = buf; s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const gain = c.createGain();
    gain.gain.value = 0;
    s.connect(f).connect(gain);
    let p: StereoPannerNode | undefined;
    if (pan) { p = c.createStereoPanner(); gain.connect(p).connect(this.dry); }
    else gain.connect(this.dry);
    s.start(0, Math.random() * buf.duration);
    return { gain, f, pan: p };
  }

  update(a: AudioFrame) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const set = (p: AudioParam, v: number, tc = 0.05) => p.setTargetAtTime(v, t, tc);
    if (t > this.gustAt) { this.gustGoal = Math.random(); this.gustAt = t + 0.8 + Math.random() * 2.6; }
    this.gust += (this.gustGoal - this.gust) * 0.02;
    const v = sat(a.speed / 34);
    const air = a.grounded || a.tumbling ? 0 : sat(a.airTime * 3.5);
    const expo = lerp(1, 0.35, a.shelter) * lerp(0.55, 1, sat(a.altitude / 1100));

    // --- Wind: ambient exposure plus the rush of your own speed. Trees and altitude change its voice.
    set(this.windLow.gain.gain, (0.10 + 0.20 * this.gust) * expo + 0.34 * v * v, 0.12);
    set(this.windLow.f.frequency, 190 + 420 * v + 120 * this.gust, 0.15);
    set(this.windMid.gain.gain, (0.035 + 0.11 * this.gust) * expo + (0.42 * v * v + 0.14 * air * v), 0.09);
    set(this.windMid.f.frequency, 380 + 900 * v + 260 * this.gust + 240 * air, 0.1);
    set(this.windMid.pan!.pan, clamp((this.gust - 0.5) * 0.9 - a.steer * 0.15, -1, 1), 0.2);
    set(this.whistle.gain.gain, 0.03 * expo * this.gust * this.gust * (1 - v) + 0.045 * air * v, 0.12);
    set(this.whistle.f.frequency, 860 + 540 * this.gust + 620 * v, 0.2);
    set(this.whistle.pan!.pan, Math.sin(t * 0.3) * 0.6, 0.3);

    // --- Skis on snow: hush of powder, tearing-silk carve, chattering crust. Silence in the air is the reward.
    const on = (a.grounded || a.tumbling ? 1 : 0) * a.active * sat(a.speed / 2.5);
    const skid = sat(Math.abs(a.slip) * 1.6 + a.brake * 0.9);
    const press = clamp(a.load, 0.2, 2.6);
    set(this.powder.gain.gain, on * (0.09 + 0.5 * v) * (0.35 + 0.65 * a.powder) * (0.75 + 0.25 * press) + (a.tumbling ? 0.35 * sat(a.speed / 10) : 0), 0.03);
    set(this.powder.f.frequency, 480 + 1500 * v + 700 * a.edge, 0.05);
    set(this.carve.gain.gain, on * v * (0.03 + 0.24 * Math.pow(a.edge, 1.4) * press) * lerp(1, 0.6, a.powder) + on * skid * 0.16 * v, 0.03);
    set(this.carve.f.frequency, 2300 + 2600 * v * (0.5 + 0.5 * a.edge) - 700 * skid, 0.04);
    const pan = clamp(a.steer * 0.42, -0.6, 0.6);
    set(this.carve.pan!.pan, pan, 0.06); set(this.powder.pan!.pan, pan * 0.5, 0.06); set(this.scrape.pan!.pan, pan, 0.06);
    const crust = on * v * (1 - a.powder) * (0.05 + 0.12 * a.edge + 0.2 * skid) + on * a.rock * 0.3 * v;
    set(this.scrape.gain.gain, crust, 0.03);
    set(this.chatterDepth.gain, crust * 0.8, 0.03);
    set(this.chatterOsc.frequency, 19 + 26 * v, 0.05);
    set(this.scrape.f.frequency, 900 + 1100 * v, 0.06);

    // --- The fjord comes up to meet you.
    set(this.water.gain.gain, 0.34 * a.shore * (0.7 + 0.3 * Math.sin(t * 0.8)), 0.3);
    if (t > this.lapAt && a.shore > 0.05) {
      const k = 0.13 * a.shore * (0.5 + Math.random() * 0.6);
      this.lap.gain.gain.cancelScheduledValues(t);
      this.lap.gain.gain.setTargetAtTime(k, t, 0.28);
      this.lap.gain.gain.setTargetAtTime(0, t + 0.7, 0.6);
      this.lap.f.frequency.setTargetAtTime(600 + Math.random() * 700, t, 0.4);
      this.lap.pan!.pan.setTargetAtTime(Math.random() * 1.4 - 0.7, t, 0.5);
      this.lapAt = t + 1.7 + Math.random() * 1.8;
    }
    if (a.fire > 0.02 && t > this.crackleAt) {
      this.hit(this.white, 'bandpass', 1500 + Math.random() * 3800, 3, 0.11 * a.fire * Math.random(), 0.012 + Math.random() * 0.03, 0);
      this.crackleAt = t + Math.random() * 0.13;
    }

    // --- Aurora music.
    if (t > this.chordAt) {
      this.chordAt = t + 9;
      this.chord = (this.chord + 1) % CHORDS.length;
      this.pad.forEach((p, i) => p.osc.forEach((o) => o.frequency.setTargetAtTime(CHORDS[this.chord][i], t, 1.1)));
    }
    const calm = 1 - a.active;
    set(this.padBus.gain, 0.15 + 0.10 * calm + 0.34 * a.flow + 0.16 * air * a.flow + 0.1 * a.shore, 0.6);
    set(this.padFilter.frequency, 480 + 1500 * a.flow + 700 * air, 0.5);
  }

  private hit(buf: AudioBuffer, type: BiquadFilterType, freq: number, q: number, gain: number, decay: number, pan: number, to = freq, attack = 0.002, wet = 0) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + attack + decay * 2);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0004, t + attack + decay * 4);
    const p = c.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    s.connect(f).connect(g).connect(p).connect(this.dry);
    if (wet) { const w = c.createGain(); w.gain.value = wet; p.connect(w).connect(this.wet); }
    s.start(t, Math.random() * (buf.duration * 0.5));
    s.stop(t + attack + decay * 4.2);
  }

  private tone(freq: number, to: number, gain: number, decay: number, type: OscillatorType = 'sine', delay = 0, wet = 0, attack = 0.004) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + decay * 1.4);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0003, t + attack + decay * 4);
    o.connect(g).connect(this.dry);
    if (wet) { const w = c.createGain(); w.gain.value = wet; g.connect(w).connect(this.wet); }
    o.start(t);
    o.stop(t + attack + decay * 4.2);
  }

  /** Kantele-like pluck. */
  private pluck(i: number, gain: number, delay = 0) {
    const f = NOTES[clamp(i, 0, NOTES.length - 1)] * 2;
    this.tone(f, f, gain, 0.34, 'triangle', delay, 0.9);
    this.tone(f * 2.003, f * 2, gain * 0.32, 0.16, 'sine', delay, 0.6);
  }

  jump(p: number) { this.hit(this.pink, 'bandpass', 500, 0.8, 0.22 + 0.2 * p, 0.07, 0, 1700, 0.012); this.tone(105, 60, 0.16, 0.06); }
  land(impact: number, powder: number, clean: number) {
    const k = sat(impact / 14);
    this.tone(lerp(120, 78, k), 34, 0.28 + 0.6 * k, 0.07 + 0.08 * k, 'sine', 0, 0.12);
    this.hit(this.pink, 'lowpass', lerp(2600, 1100, powder), 0.5, 0.35 + 0.6 * k, 0.10 + 0.14 * k * (0.5 + powder), 0, 240, 0.004, 0.18);
    this.hit(this.white, 'highpass', 2600, 0.5, 0.10 + 0.12 * k, 0.12, 0, 5200, 0.02);
    if (clean > 0.6 && k > 0.25) this.pluck(5 + Math.floor(Math.random() * 3), 0.09, 0.05);
  }
  brush(force: number, pan: number, rock: boolean) {
    if (rock) { this.tone(190, 70, 0.4 * force + 0.15, 0.05, 'square'); this.hit(this.white, 'bandpass', 900, 1.5, 0.5 * force + 0.2, 0.05, pan, 400); }
    else {
      this.hit(this.white, 'bandpass', 2300, 0.7, 0.34 + 0.3 * force, 0.10, pan, 900, 0.004, 0.1);
      this.tone(170, 80, 0.22 + 0.4 * force, 0.04, 'triangle');
      this.hit(this.pink, 'lowpass', 1500, 0.4, 0.34, 0.26, pan, 300, 0.09);
    }
  }
  tumble() { for (let k = 0; k < 4; k++) setTimeout(() => { this.hit(this.pink, 'lowpass', 900 - k * 120, 0.5, 0.65 - k * 0.12, 0.13, (Math.random() - 0.5) * 0.7, 160, 0.01, 0.15); this.tone(90, 38, 0.4 - k * 0.08, 0.07); }, k * 190); }
  near(pan: number) { this.hit(this.pink, 'bandpass', 700, 1.6, 0.42, 0.075, pan, 2100, 0.05); }
  carveLink(e: number) { this.hit(this.white, 'bandpass', 1500, 0.9, 0.10 * e, 0.07, 0, 4200, 0.03); }
  wisp() { this.pluck([3, 5, 6, 8, 9, 10, 11][this.step++ % 7], 0.12); }
  resetWisps() { this.step = 0; }
  trick(level: number) { for (let k = 0; k < 2 + Math.min(4, level); k++) this.pluck(3 + k * 2, 0.10, 0.06 + k * 0.075); }
  zone() { this.pluck(0, 0.10); this.pluck(3, 0.08, 0.16); this.pluck(5, 0.07, 0.32); }
  finish() {
    [0, 3, 5, 7, 8, 10].forEach((n, i) => this.pluck(n, 0.15, i * 0.13));
    // A boat horn answers from across the water.
    this.tone(98, 97, 0.12, 0.7, 'sawtooth', 1.5, 1.4, 0.25);
    this.tone(147, 146, 0.07, 0.7, 'sawtooth', 1.5, 1.4, 0.25);
  }
  ui() { this.pluck(5, 0.06); }
  fade(level: number) { if (this.ctx && !this.muted) this.master.gain.setTargetAtTime(0.9 * level, this.ctx.currentTime, 0.12); }
}

export const shoreAmount = (d: number) => smooth(2050, 2660, d);
