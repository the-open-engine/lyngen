import * as THREE from 'three';
import { clamp, damp, lerp, sat, smooth } from '../core/math.ts';
import { Input } from '../core/input.ts';
import type { Action } from '../core/input.ts';
import { HeightField, FLANK_SPEC, NEAR_SPEC, RANGE_SPEC } from '../world/heightfield.ts';
import { forestShelter, scatter } from '../world/scatter.ts';
import type { Scatter } from '../world/scatter.ts';
import { centerX, FINISH_D, gladeLines, START_D, SUMMIT_H, ZONES } from '../world/layout.ts';
import { installAtmosphere, LAYER_REFLECT, LightRig, makeNoiseTexture } from '../render/atmosphere.ts';
import { buildFarTerrain, makeTerrainMaterial, NearTerrain } from '../render/terrain.ts';
import { TrackMaps } from '../render/tracks.ts';
import { Sky } from '../render/sky.ts';
import { Fjord } from '../render/water.ts';
import { Vegetation } from '../render/vegetation.ts';
import { Village } from '../render/village.ts';
import { AirCrystals, SnowSpray, WispField } from '../render/particles.ts';
import { SkierRig } from '../render/skier.ts';
import { Post } from '../render/post.ts';
import { GameAudio, shoreAmount } from '../audio/audio.ts';
import { Hud } from '../ui/hud.ts';
import { CameraRig, VIEWS } from './camera.ts';
import { SkierSim } from './physics.ts';
import type { Controls, SimEvent } from './physics.ts';

export type Mode = 'title' | 'ride' | 'pause' | 'outro' | 'end';
const STEP = 1 / 120;
const SAVE = 'lyngen.best.v1';
const NO_INPUT: Controls = { steer: 0, tuck: 0, brake: 0, jump: false };

interface Tier { shadow: number; samples: number; aurora: number; steps: number; reflect: number; spray: number; crystals: number; detail: number; dpr: number }
const TIERS: Record<'low' | 'high', Tier> = {
  low: { shadow: 1024, samples: 2, aurora: 384, steps: 18, reflect: 512, spray: 4000, crystals: 900, detail: 60, dpr: 1.25 },
  high: { shadow: 2048, samples: 4, aurora: 640, steps: 30, reflect: 1024, spray: 9000, crystals: 2200, detail: 105, dpr: 1.75 },
};

const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0));

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly input: Input;
  readonly audio = new GameAudio();
  readonly hud: Hud;
  mode: Mode = 'title';
  time = 0;
  sim!: SkierSim;
  camera!: CameraRig;
  /** When set (tests and capture), replaces player input. */
  pilot: ((s: SkierSim) => Controls) | null = null;

  private tier: Tier;
  private field!: HeightField;
  private world!: Scatter;
  private lights!: LightRig;
  private terrain!: NearTerrain;
  private tracks!: TrackMaps;
  private sky!: Sky;
  private fjord!: Fjord;
  private veg!: Vegetation;
  private village!: Village;
  private spray!: SnowSpray;
  private crystals!: AirCrystals;
  private wisps!: WispField;
  private rig!: SkierRig;
  private post!: Post;

  private acc = 0;
  private prev = { x: 0, y: 0, z: 0 };
  private pos = new THREE.Vector3();
  private titleT = 0;
  private blend = 1;
  private blendPos = new THREE.Vector3();
  private blendQ = new THREE.Quaternion();
  private blendFov = 50;
  private outroT = 0;
  private lampOn = true;
  private lampLevel = 0;
  private auroraLevel = 0.45;
  private sprayAcc = 0;
  private driftAcc = 0;
  private fade = 1;

  // Run stats.
  private runTime = 0; private score = 0; private flow = 0; private top = 0; private airTotal = 0; private falls = 0; private wispCount = 0;
  private bestTrick = { name: 'A clean descent', pts: 0 };
  private zone = -1; private tips = new Set<string>(); private tipT = 0; private runs = 0; private linked = 0;
  private repeats = new Map<string, number>();

  private scale = 1; private frameMs = 16; private scaleClock = 0; private fixedScale = 0;

  constructor(app: HTMLElement) {
    const q = new URLSearchParams(location.search);
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.tier = { ...TIERS[(q.get('quality') as 'low' | 'high') in TIERS ? (q.get('quality') as 'low' | 'high') : mobile ? 'low' : 'high'] };
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    app.append(this.renderer.domElement);
    this.input = new Input(app);
    this.input.onAction = (a) => this.action(a);
    this.hud = new Hud(app, {
      start: () => this.begin(), resume: () => this.resume(), restart: () => this.restart(), pause: () => this.pause(),
      mute: () => { this.audio.setMuted(!this.audio.muted); return this.audio.muted; },
      motion: () => (this.camera.reducedMotion = !this.camera.reducedMotion),
      quality: () => this.cycleScale(),
    });
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); });
  }

  async load() {
    installAtmosphere();
    this.scene.fog = new THREE.FogExp2(0x000000, 0.0001);
    const { scene, renderer: r } = this;
    const near = new HeightField(NEAR_SPEC), flank = new HeightField(FLANK_SPEC), range = new HeightField(RANGE_SPEC);
    const run = async (f: HeightField, a: number, b: number, label: string) => {
      let last = performance.now();
      for (const p of f.generate()) {
        if (performance.now() - last > 40) { this.hud.progress(lerp(a, b, p), label); await nextFrame(); last = performance.now(); }
      }
    };
    await run(near, 0, 0.5, 'Raising the Lyngen Alps');
    await run(range, 0.5, 0.68, 'Carving the far shore');
    await run(flank, 0.68, 0.8, 'Carving the far shore');
    this.field = near;
    this.hud.progress(0.82, 'Planting birch and spruce');
    await nextFrame();
    this.world = scatter(near);
    const noise = makeNoiseTexture();
    const aniso = Math.min(8, r.capabilities.getMaxAnisotropy());

    // The village bakes lamp light into the ground, so it comes before the terrain textures.
    this.village = new Village(near, this.world.cabins);
    scene.add(this.village.group);
    this.hud.progress(0.88, 'Lighting the rorbuer');
    await nextFrame();

    this.tracks = new TrackMaps();
    this.terrain = new NearTerrain(near, makeTerrainMaterial(near, noise, this.tracks, aniso));
    scene.add(this.terrain.group);
    const farMat = makeTerrainMaterial(range, noise, null, aniso);
    scene.add(buildFarTerrain(range, farMat, 2, false, true));
    scene.add(buildFarTerrain(flank, makeTerrainMaterial(flank, noise, null, aniso), 2, true, false));
    this.lights = new LightRig(scene, this.tier.shadow);
    this.sky = new Sky(noise, this.tier.aurora, this.tier.steps);
    scene.add(this.sky.mesh);
    this.fjord = new Fjord(noise, this.tier.reflect);
    scene.add(this.fjord.mesh);
    this.hud.progress(0.92, 'Planting birch and spruce');
    await nextFrame();
    this.veg = new Vegetation(this.world.props);
    scene.add(this.veg.group);
    this.spray = new SnowSpray(this.tier.spray);
    this.crystals = new AirCrystals(this.tier.crystals);
    this.wisps = new WispField(this.world.wisps);
    scene.add(this.spray.points, this.crystals.points, this.wisps.points);
    this.rig = new SkierRig();
    scene.add(this.rig.root);
    this.post = new Post(this.tier.samples);

    this.sim = new SkierSim(near, this.world.obstacles);
    this.camera = new CameraRig(near);
    this.camera.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.camera.cam.layers.enable(LAYER_REFLECT);
    this.placeAtStart();
    this.resize();
    this.hud.progress(0.97, 'Waiting for the aurora');
    await nextFrame();
    this.terrain.update(this.sim.x, this.sim.z, true);
    this.camera.title(this.sim, 0);
    this.update(1 / 60);
    // Compile every material now, including those hidden by culling, so the first descent never hitches.
    const hidden: THREE.Object3D[] = [];
    this.veg.group.children.forEach((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    await r.compileAsync(scene, this.camera.cam);
    hidden.forEach((o) => (o.visible = false));
    this.render();
    this.hud.progress(1);
    this.hud.mode('title');
    this.hud.loaded();
  }

  private placeAtStart() {
    this.sim.reset(0, START_D, 0, 0);
    this.prev.x = this.sim.x; this.prev.y = this.sim.y; this.prev.z = this.sim.z;
    this.acc = 0;
  }

  // --- Flow control -------------------------------------------------------------------------------------

  private action(a: Action) {
    if (!this.sim) return;
    if (a === 'start') {
      if (this.mode === 'title') this.begin();
      else if (this.mode === 'end' && this.outroT > 3.2) this.restart();
    } else if (a === 'pause') { if (this.mode === 'pause') this.resume(); else this.pause(); }
    else if (a === 'restart') { if (this.mode !== 'title') this.restart(); }
    else if (a === 'view') this.camera.view = VIEWS[(VIEWS.indexOf(this.camera.view) + 1) % VIEWS.length];
    else if (a === 'mute') { this.audio.setMuted(!this.audio.muted); this.hud.sound(this.audio.muted); }
    else if (a === 'lamp') this.lampOn = !this.lampOn;
  }

  begin() {
    if (this.mode !== 'title' || !this.sim) return;
    this.audio.start();
    this.audio.ui();
    this.startRun(true);
  }

  restart() {
    if (!this.sim) return;
    this.audio.start();
    this.audio.fade(1);
    this.startRun(false);
  }

  private startRun(fromTitle: boolean) {
    const c = this.camera.cam;
    this.placeAtStart();
    this.camera.snap(this.sim);
    this.rig.reset();
    this.tracks.clear();
    this.runTime = this.score = this.flow = this.top = this.airTotal = this.falls = this.wispCount = this.linked = 0;
    this.bestTrick = { name: 'A clean descent', pts: 0 };
    this.repeats.clear();
    this.zone = -1;
    this.outroT = 0;
    this.tipT = 0;
    this.runs++;
    for (const w of this.world.wisps) w.taken = false;
    this.wisps.reset();
    this.audio.resetWisps();
    this.hud.resetScore();
    if (fromTitle) {
      this.blendPos.copy(c.position); this.blendQ.copy(c.quaternion); this.blendFov = c.fov; this.blend = 0;
    } else {
      this.blend = 1;
      this.fade = 0;
      this.terrain.update(this.sim.x, this.sim.z, true);
    }
    this.mode = 'ride';
    this.hud.mode('ride');
  }

  pause() {
    if (this.mode !== 'ride') return;
    this.mode = 'pause';
    this.hud.mode('pause');
    this.audio.fade(0.12);
  }

  resume() {
    if (this.mode !== 'pause') return;
    this.mode = 'ride';
    this.hud.mode('ride');
    this.audio.fade(1);
  }

  private finishRun() {
    this.mode = 'outro';
    this.outroT = 0;
    this.sim.autoStop = true;
    this.audio.finish();
    const under = Math.max(0, 210 - this.runTime);
    this.score += Math.round(under * 25);
    let best = 0;
    try { best = Number(localStorage.getItem(SAVE)) || 0; } catch { /* storage may be unavailable */ }
    const score = Math.round(this.score);
    const record = score > best;
    if (record) try { localStorage.setItem(SAVE, String(score)); } catch { /* ignore */ }
    const [title, sub] =
      this.falls === 0 && score > 40000 ? ['A line to remember', 'Ridge to fjord without a single fall. They saw your headlamp from the jetty.']
      : score > 40000 ? ['Hell of a ride', 'Loud, fast and very much alive.']
      : this.falls === 0 ? ['Clean to the water', 'Not one fall from the ridge to the shore.']
      : ['Down at the fjord', 'The fire is lit and there is coffee on. The ridge will still be there.'];
    this.hud.summary({
      title, sub, time: this.runTime, top: this.top, air: this.airTotal, best: this.bestTrick.name, wisps: `${this.wispCount} of ${this.world.wisps.length}`,
      falls: this.falls, score, record, bestScore: Math.max(best, score),
    });
    this.hud.mode('outro');
  }

  // --- Simulation ---------------------------------------------------------------------------------------

  private events(list: SimEvent[]) {
    const s = this.sim, a = this.audio;
    const mult = this.mult();
    for (const e of list) {
      switch (e.type) {
        case 'jump': a.jump(e.power); this.spray.burst(s.x, s.y, s.z, 10, { vx: s.vx * 0.5, vz: s.vz * 0.5, spread: 1.2, up: 1.4, size: 0.4, life: 0.8, alpha: 0.4, area: 0.4 }); break;
        case 'land': {
          if (e.air < 0.22) break;
          const k = sat(e.impact / 13);
          a.land(e.impact, s.surf.powder, e.clean);
          const n = Math.round(14 + 85 * k * (0.4 + s.surf.powder));
          this.spray.burst(s.x, s.y, s.z, n, { vx: s.vx * 0.55, vy: 0, vz: s.vz * 0.55, spread: 2 + 5 * k, up: 1.5 + 4.2 * k, size: 0.45 + 0.75 * k, life: 1.1 + 0.9 * k, alpha: 0.45, area: 0.7 });
          this.camera.shake(0.18 + 0.6 * k);
          if (s.tumble > 0) break;
          this.landed(e, mult);
          break;
        }
        case 'brush': {
          const side = Math.sign((e.x - s.x) * Math.cos(s.heading) + (e.z - s.z) * Math.sin(s.heading)) || 1;
          a.brush(e.force, side * 0.6, e.kind !== 'tree');
          this.camera.shake(0.3 + 0.5 * e.force);
          if (e.kind === 'tree') this.spray.burst(e.x, s.y + 1, e.z, 60, { spread: 1.1, up: -0.5, size: 0.5, life: 2.0, alpha: 0.5, area: 1.3, tall: 3.8 });
          else this.spray.burst(s.x, s.y, s.z, 24, { spread: 2, up: 2, size: 0.35, life: 0.9, alpha: 0.5, area: 0.5 });
          this.flow = Math.max(0, this.flow - 0.10 - 0.1 * e.force);
          break;
        }
        case 'tumble':
          a.tumble();
          this.falls++;
          this.flow *= 0.4;
          this.linked = 0;
          this.camera.shake(0.9);
          this.spray.burst(s.x, s.y, s.z, 110, { vx: s.vx * 0.6, vz: s.vz * 0.6, spread: 5, up: 4, size: 1.0, life: 1.9, alpha: 0.5, area: 1.1 });
          break;
        case 'near':
          a.near(s.steer >= 0 ? -0.6 : 0.6);
          this.award(60 * mult, 0.045);
          if (e.speed > 17) this.hud.callout('Close one', `+${60 * mult}`);
          break;
        case 'carve': {
          this.linked++;
          a.carveLink(e.energy);
          const pts = Math.round(20 * e.energy + Math.min(60, this.linked * 4)) * mult;
          this.award(pts, 0.022 + 0.03 * e.energy);
          this.camera.punch(0.35 * e.energy);
          if (this.linked % 6 === 0) this.hud.callout(`${this.linked} linked turns`, `+${pts}`);
          break;
        }
        case 'takeoff': this.camera.punch(0.25); break;
        case 'recover': break;
      }
    }
  }

  private landed(e: Extract<SimEvent, { type: 'land' }>, mult: number) {
    const spin = Math.abs(e.spin), flips = Math.abs(e.flips), grab = e.grab > 0.25;
    const parts: string[] = [];
    if (flips) parts.push((flips > 1 ? ['Double ', 'Triple '][Math.min(1, flips - 2)] : '') + (e.flips > 0 ? 'front flip' : 'backflip'));
    if (spin >= 180) parts.push(String(spin));
    if (grab) parts.push('safety grab');
    let name = parts.join(' ');
    let pts = e.air > 0.6 ? e.air * e.air * 110 + 40 : 0;
    pts += (spin / 180) * 130 + flips * 420 + (grab ? 90 + e.grab * 120 : 0);
    if (!name) {
      if (e.air < 0.75) return;
      name = e.air > 2.4 ? 'Huge air' : e.air > 1.5 ? 'Big air' : 'Air';
    }
    name = name[0].toUpperCase() + name.slice(1);
    if (e.clean > 0.62) pts *= 1.25;
    // Variety is worth more than repetition.
    const seen = this.repeats.get(name) ?? 0;
    this.repeats.set(name, seen + 1);
    pts /= 1 + seen * 0.45;
    pts = Math.round((pts * mult) / 10) * 10;
    this.award(pts, (0.04 + Math.min(0.2, pts / 7000)) / (1 + seen * 0.3));
    if (spin || flips || grab || e.air > 1.5) this.audio.trick(Math.min(4, Math.floor(spin / 360) + flips * 2 + (grab ? 1 : 0)));
    this.hud.callout(name, `${e.air.toFixed(1)} s${e.clean > 0.62 ? ', stomped' : ''}  +${pts.toLocaleString('en')}`);
    if (pts > this.bestTrick.pts) this.bestTrick = { name: parts.length ? name : `${name}, ${e.air.toFixed(1)} s`, pts };
  }

  private award(pts: number, flow: number) { this.score += pts; this.flow = Math.min(1, this.flow + flow); }
  private mult() { return 1 + Math.min(4, Math.floor(this.flow * 5)); }

  private simulate(dt: number) {
    const s = this.sim;
    const c = this.mode === 'ride' ? (this.pilot ? this.pilot(s) : this.input.poll()) : NO_INPUT;
    this.acc = Math.min(this.acc + dt, 0.12);
    while (this.acc >= STEP) {
      this.prev.x = s.x; this.prev.y = s.y; this.prev.z = s.z;
      s.step(STEP, c);
      this.acc -= STEP;
      this.stampTracks();
      if (this.mode !== 'ride') continue;
      this.runTime += STEP;
      this.top = Math.max(this.top, s.speed);
      if (!s.grounded && s.airTime > 0.2) this.airTotal += STEP;
      for (let i = 0; i < this.world.wisps.length; i++) {
        const w = this.world.wisps[i];
        if (w.taken || Math.abs(w.z - s.z) > 3.2 || Math.abs(w.x - s.x) > 2.9 || Math.abs(w.y - s.y - 0.9) > 3.1) continue;
        w.taken = true;
        this.wispCount++;
        this.wisps.take(i, this.time);
        this.audio.wisp();
        this.award(25 * this.mult(), 0.022);
      }
    }
    if (s.events.length) { this.events(s.events); s.events.length = 0; }
    if (this.mode === 'ride') {
      this.flow = Math.max(0, this.flow - dt * (s.speed > 16 ? 0.012 : 0.04));
      this.score += s.speed * dt * 0.9 * this.mult();
      let z = 0;
      while (z < ZONES.length - 1 && s.d >= ZONES[z + 1].d) z++;
      if (z > this.zone) {
        this.zone = z;
        this.hud.zoneCard(ZONES[z].name, ZONES[z].sub);
        if (z) this.audio.zone();
      }
      this.coach(dt);
      if (s.d >= FINISH_D) this.finishRun();
    }
  }

  /** Teach by doing: one line at a time, dismissed the moment the player shows they have it. */
  private coach(dt: number) {
    this.tipT += dt;
    const s = this.sim, done = this.tips, c = this.input.state;
    if (this.runs > 1 && done.size >= 3) { this.hud.hint(''); return; }
    const touch = this.input.touch;
    if (Math.abs(s.steer) > 0.6 && s.speed > 5) done.add('steer');
    if (c.jump && s.grounded) done.add('jump');
    if (c.tuck && s.grounded && s.speed > 9) done.add('tuck');
    if (this.tipT < 2.6) { this.hud.hint(''); return; }
    if (!done.has('steer')) this.hud.hint(touch ? '<b>Drag</b> on the left side to carve' : '<b>← →</b> to carve');
    else if (!done.has('jump') && s.d > 110) this.hud.hint(touch ? '<b>Hold</b> on the right, let go at the lip to jump' : 'Hold <b>Space</b>, let go at the lip to jump');
    else if (!done.has('tuck') && s.d > 330) this.hud.hint(touch ? '<b>Swipe up</b> on the right to tuck' : '<b>↑</b> to tuck for speed');
    else this.hud.hint('');
    if (s.d > 900) { done.add('jump'); done.add('tuck'); }
  }

  private stampTracks() {
    const s = this.sim, t = this.tracks;
    if ((!s.grounded && !s.tumble) || (s.tumble && s.gap > 0.1)) { t.lift(); return; }
    const cs = Math.cos(s.heading), sn = Math.sin(s.heading);
    const pw = s.surf.powder, slip = sat(Math.abs(s.slip) * 0.9 + s.brake * 0.55);
    if (s.tumble > 0) { t.body.add(s.x, s.z, 0.55, 0.13); t.left.lift(); t.right.lift(); return; }
    const st = 0.16, hw = 0.075 + 0.05 * pw + slip * 0.42;
    const dep = (0.045 + 0.07 * pw + 0.035 * s.edge) * lerp(1, 0.75, slip) * (1 - s.surf.rock);
    // Weight sits on the outside ski.
    const out = clamp(s.latG, -1, 1) * 0.3;
    t.left.add(s.x - cs * st, s.z - sn * st, hw, dep * (1 + out));
    t.right.add(s.x + cs * st, s.z + sn * st, hw, dep * (1 - out));
    t.body.add(s.x, s.z, 0.34 + 0.2 * pw + slip * 0.35, 0.055 * pw, 0.4);
  }

  private emitSnow(dt: number) {
    const s = this.sim;
    if (s.grounded && s.speed > 2.5 && !s.tumble) {
      const v = sat(s.speed / 26), pw = s.surf.powder;
      const work = s.edge * 1.15 + sat(Math.abs(s.slip) * 1.5) + s.brake * 1.5;
      this.sprayAcc += dt * s.contact * v * (110 + 260 * pw + 1150 * work * (0.5 + 0.5 * pw));
      const cs = Math.cos(s.heading), sn = Math.sin(s.heading);
      const out = Math.abs(s.latG) > 0.12 ? -Math.sign(s.latG) : s.brake > 0.2 ? s.skidSide : 0;
      while (this.sprayAcc >= 1) {
        this.sprayAcc--;
        const b = this.rig.bootWorld[Math.random() < 0.5 + out * 0.3 ? 1 : 0];
        const back = Math.random() * 0.9 - 0.25, t = Math.random() * dt;
        const x = b.x - Math.sin(s.heading) * back - s.vx * t, z = b.z + Math.cos(s.heading) * back - s.vz * t;
        const fine = Math.random() < 0.3;
        const throwV = work * s.speed * (0.10 + 0.22 * Math.random());
        const side = out ? out * throwV + (Math.random() - 0.5) * 1.2 : (Math.random() - 0.5) * (1.5 + 2.4 * v);
        const up = 0.4 + Math.random() * (0.9 + 1.4 * pw * v + 2.9 * Math.min(1.4, work) * v);
        const carry = 0.30 + 0.35 * Math.random();
        this.spray.emit(x, b.y + 0.05, z, s.vx * carry + cs * side, s.vy * carry + up, s.vz * carry + sn * side,
          fine ? 1.1 : 2.4 + Math.random() * 2, fine ? 0.5 + Math.random() * 0.6 : 0.5 + Math.random() * (0.7 + 0.8 * pw),
          fine ? 0.03 + Math.random() * 0.04 : (0.16 + 0.42 * Math.random()) * (0.6 + 0.7 * pw), fine ? 0.8 : 0.20 + 0.30 * Math.random() * (0.6 + work * 0.6));
      }
    }
    if (s.tumble > 0 && s.gap < 0.5) {
      this.sprayAcc += dt * 190 * sat(s.speed / 12);
      while (this.sprayAcc >= 1) {
        this.sprayAcc--;
        const a = Math.random() * Math.PI * 2, r = 0.8 * Math.random();
        this.spray.emit(s.x + Math.cos(a) * r, s.y + 0.2, s.z + Math.sin(a) * r, s.vx * 0.55 + Math.cos(a) * 3, s.vy * 0.5 + 1.5 + Math.random() * 3, s.vz * 0.55 + Math.sin(a) * 3,
          2.6, 0.7 + Math.random() * 0.9, 0.4 + Math.random() * 0.8, 0.3 + Math.random() * 0.25);
      }
    }
    // Spindrift: wind lifting snow off exposed ground, strongest on the ridge.
    const expo = lerp(1, 0.12, smooth(40, 900, s.d)) * (1 - forestShelter(s.d));
    this.driftAcc += dt * 70 * expo;
    const c = this.camera.cam.position;
    while (this.driftAcc >= 1) {
      this.driftAcc--;
      const x = c.x + (Math.random() - 0.5) * 70 - 8, z = c.z - Math.random() * 60 + 8;
      this.spray.emit(x, this.field.heightAt(x, z) + 0.12, z, 8 + Math.random() * 5, 0.5 + Math.random() * 0.5, 1 + Math.random() * 2, 5, 1.2 + Math.random() * 2, 0.8 + Math.random() * 1.6, 0.05 + 0.07 * Math.random());
    }
  }

  // --- Frame --------------------------------------------------------------------------------------------

  update(dt: number) {
    if (this.mode === 'pause') return;
    this.time += dt;
    const s = this.sim;
    if (this.mode !== 'title') this.simulate(dt);
    const k = this.mode === 'title' ? 1 : this.acc / STEP;
    this.pos.set(lerp(this.prev.x, s.x, k), lerp(this.prev.y, s.y, k), lerp(this.prev.z, s.z, k));
    this.rig.update(s, this.pos.x, this.pos.y, this.pos.z, dt, this.time);
    this.rig.setFirstPerson(this.camera.view === 'helmet' && this.mode === 'ride' && this.blend >= 1);

    if (this.mode === 'title') this.camera.title(s, (this.titleT += dt));
    else if (this.mode === 'ride') {
      this.camera.follow(s, this.pos.x, this.pos.y, this.pos.z, dt, this.time, this.rig.lampPos);
      if (this.blend < 1) {
        this.blend = Math.min(1, this.blend + dt / 1.9);
        const c = this.camera.cam, e = this.blend * this.blend * (3 - 2 * this.blend);
        c.position.lerpVectors(this.blendPos, c.position, e);
        const q = c.quaternion.clone();
        c.quaternion.copy(this.blendQ).slerp(q, e);
        c.fov = lerp(this.blendFov, c.fov, e);
        c.updateProjectionMatrix();
      }
    } else {
      this.outroT += dt;
      this.camera.finish(s, this.outroT, dt);
      if (this.mode === 'outro' && this.outroT > 2.6) { this.mode = 'end'; this.hud.mode('end'); }
    }
    this.camera.cam.updateMatrixWorld();

    this.spray.time = this.time;
    this.emitSnow(dt);
    const cam = this.camera.cam.position;
    const goal = this.mode === 'title' ? 0.62 : this.mode === 'ride' ? 0.36 + 0.64 * this.flow : 0.95;
    this.auroraLevel = damp(this.auroraLevel, goal, 0.8, dt);
    this.lampLevel = damp(this.lampLevel, this.lampOn && this.mode !== 'title' ? 1 : 0, 3, dt);

    const L = this.lights;
    L.setAurora(this.auroraLevel);
    const f = this.mode === 'title' ? 12 : 26;
    L.follow(this.pos.x + Math.sin(s.heading) * f, this.pos.y - f * 0.4, this.pos.z - Math.cos(s.heading) * f);
    L.lamp.position.copy(this.rig.lampPos);
    L.lamp.target.position.copy(this.rig.lampPos).addScaledVector(this.rig.lampDir, 10);
    L.lamp.intensity = this.lampLevel * 5.5;

    this.terrain.update(this.pos.x, this.pos.z);
    this.veg.update(cam, this.time, this.tier.detail);
    const h = this.post.scene.height;
    this.village.update(this.time, h, L.fire, cam.distanceTo(this.village.firePos));
    this.spray.update(this.time, h);
    this.crystals.update(this.time, dt, h, lerp(1, 0.6, forestShelter(s.d)), lerp(1, 0.15, smooth(60, 700, s.d)));
    this.wisps.update(this.time, h);

    this.fade = damp(this.fade, 1, 4, dt);
    this.post.fade = this.fade;
    this.post.speed = this.camera.reducedMotion ? 0 : damp(this.post.speed, this.mode === 'ride' ? smooth(17, 36, s.speed) : 0, 3, dt);
    this.post.frost = damp(this.post.frost, s.tumble > 0 ? 0.55 : 0, s.tumble > 0 ? 10 : 1.6, dt);

    if (this.mode === 'ride') this.hud.frame(s.speed, s.d, (s.y / SUMMIT_H) * SUMMIT_H, this.runTime, this.score, this.flow, this.mult(), dt);
    this.audio.update({
      speed: this.mode === 'title' ? 0 : s.speed, grounded: s.grounded, airTime: s.airTime, edge: s.edge, slip: s.slip, brake: s.brake, load: s.load, powder: s.surf.powder, rock: s.surf.rock,
      steer: s.steer, altitude: s.y, shelter: forestShelter(s.d), shore: shoreAmount(s.d), fire: 1 - smooth(8, 70, cam.distanceTo(this.village.firePos)), flow: this.mode === 'ride' ? this.flow : 0.5,
      tumbling: s.tumble > 0, active: this.mode === 'title' ? 0 : 1,
    });
  }

  render() {
    const r = this.renderer, cam = this.camera.cam;
    r.info.reset();
    this.tracks.render(r, this.pos.x, this.pos.z);
    r.setClearColor(0x05080f, 1);
    this.sky.update(r, this.time, this.auroraLevel);
    this.fjord.update(r, this.scene, cam, this.time);
    r.setRenderTarget(this.post.scene);
    r.clear();
    r.render(this.scene, cam);
    this.post.render(r, this.time);
    this.spray.afterRender();
  }

  resize() {
    if (!this.post) return;
    const w = Math.max(2, innerWidth), h = Math.max(2, innerHeight);
    const ratio = Math.min(devicePixelRatio || 1, this.tier.dpr) * (this.fixedScale || this.scale);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.post.resize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.camera.cam.aspect = w / h;
    this.camera.cam.updateProjectionMatrix();
  }

  private cycleScale(): string {
    const next = this.fixedScale === 0 ? 1 : this.fixedScale === 1 ? 0.7 : 0;
    this.fixedScale = next;
    this.resize();
    return next === 0 ? 'auto' : next === 1 ? 'full' : 'reduced';
  }

  /** Hold frame rate by trading pixels, never by dropping simulation steps. */
  adapt(ms: number) {
    if (this.fixedScale || this.mode === 'pause') return;
    ms = Math.min(ms, 120);
    this.frameMs = lerp(this.frameMs, ms, 0.06);
    if ((this.scaleClock += ms) < 1200) return;
    this.scaleClock = 0;
    const old = this.scale;
    if (this.frameMs > 21) this.scale = Math.max(0.5, this.scale * 0.88);
    else if (this.frameMs < 17.2 && this.scale < 1) this.scale = Math.min(1, this.scale * 1.05);
    if (Math.abs(old - this.scale) > 0.01) this.resize();
  }

  /** Development helper: where the marked lines run. */
  lineX(d: number, g: 0 | 1 | 2) { return centerX(d) + gladeLines(d)[g]; }
}
