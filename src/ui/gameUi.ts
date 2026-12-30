import { ArrivalCard } from './arrival';
import { Drawer } from './drawer';
import { Hud, type HudData } from './hud';
import './styles.css';
import { Title } from './title';

export interface UiActions { resume(): void; restart(): void; seed(s: string): void; mute(): void; openSeed(): void }

/** One facade over title, HUD, drawer and result card. Reads state, never changes it. */
export class GameUi {
  private layer = document.createElement('div');
  private title: Title; private hud: Hud; private drawer: Drawer; private card: ArrivalCard;
  private arrived = false;

  constructor(host: HTMLElement, act: UiActions) {
    host.append(this.layer);
    this.title = new Title(this.layer);
    this.hud = new Hud(this.layer, act.openSeed);
    this.card = new ArrivalCard(this.layer, act.restart, act.openSeed);
    this.drawer = new Drawer(this.layer, act);
  }

  setSeed(s: string, profile: [number, number][]): void { this.hud.setSeed(s); this.hud.setProfile(profile); }
  setMuted(m: boolean): void { this.drawer.setMuted(m); }
  summit(): void { this.title.show(); this.hud.setLive(false); this.hud.clearFlash(); this.card.hide(); this.arrived = false; }
  run(): void { this.title.melt(); this.hud.setLive(true); }
  showcase(): void { this.title.hide(); this.hud.setLive(true); this.card.hide(); }
  arrive(time: number, best: number, isBest: boolean): void { this.arrived = true; this.card.show(time, best, isBest); this.hud.setLive(false); }
  pause(seed: string): void { this.drawer.open(seed); this.card.hide(); }
  unpause(): void { this.drawer.close(); if (this.arrived) this.card.reveal(); }
  flash(t: string): void { this.hud.flash(t); }
  update(d: HudData): void { this.hud.update(d); }
  dispose(): void { this.layer.remove(); }
}
