/** Collects GPU resources so a seed switch releases exactly what it created. */
export class Disposer {
  private readonly items: { dispose(): void }[] = [];

  track<T extends { dispose(): void }>(item: T): T {
    this.items.push(item);
    return item;
  }

  disposeAll(): void {
    for (const item of this.items) item.dispose();
    this.items.length = 0;
  }
}
