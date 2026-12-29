/** Owns GPU and DOM resources so a whole world can be released in one call. */
export class ResourceScope {
  private items: { dispose(): void }[] = [];
  add<T extends { dispose(): void }>(r: T): T { this.items.push(r); return r; }
  onDispose(fn: () => void): void { this.items.push({ dispose: fn }); }
  dispose(): void { for (const r of this.items.splice(0).reverse()) r.dispose(); }
}
