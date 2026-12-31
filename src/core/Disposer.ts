/** Tracks anything with a teardown. World scope is flushed on seed switch, session scope on exit. */
export class Disposer {
  private items: (() => void)[] = [];

  add<R extends { dispose(): void }>(item: R): R {
    this.items.push(() => item.dispose());
    return item;
  }

  defer(fn: () => void): void {
    this.items.push(fn);
  }

  listen<K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.items.push(() => target.removeEventListener(type, fn, opts));
  }

  dispose(): void {
    for (const fn of this.items.reverse()) fn();
    this.items = [];
  }
}
