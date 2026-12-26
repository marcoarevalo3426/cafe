// Visible images have priority. Background work starts only after the initial
// viewport's images have settled, with at most two image requests in flight.
export class MenuImageQueue {
  readonly ready = new Set<string>();
  private settled = new Set<string>();
  private visible = new Set<string>();
  private running = new Set<string>();
  private sealed = false;
  private stopped = false;
  constructor(
    private urls: string[],
    private load: (url: string) => Promise<unknown>,
    private change: () => void,
  ) {}
  show(url: string) {
    this.visible.add(url);
    this.pump();
  }
  seal() {
    this.sealed = true;
    this.pump();
  }
  stop() {
    this.stopped = true;
  }
  private pump() {
    if (this.stopped) return;
    const initialDone =
      this.sealed && [...this.visible].every((url) => this.settled.has(url));
    const candidates = [...this.visible, ...(initialDone ? this.urls : [])];
    for (const url of candidates) {
      if (this.running.size >= 2) break;
      if (this.settled.has(url) || this.running.has(url)) continue;
      this.running.add(url);
      void this.load(url)
        .then(
          () => this.ready.add(url),
          () => {},
        )
        .finally(() => {
          this.running.delete(url);
          this.settled.add(url);
          if (!this.stopped) {
            this.change();
            this.pump();
          }
        });
    }
  }
}
