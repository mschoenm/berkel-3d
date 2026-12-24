/** Lowers the resolution on slow machines, and raises it again when there is time. */
const STEPS = [0.6, 0.75, 1, 1.25, 1.5, 2];

export class Quality {
  private level: number;
  private top: number;
  private times: number[] = [];
  private wait = 0;
  /** Counts how often a level proved too slow, so it does not keep switching. */
  private failed = new Map<number, number>();
  private changed: (pixelRatio: number) => void;

  constructor(deviceRatio: number, changed: (pixelRatio: number) => void) {
    this.top = Math.max(0, STEPS.findLastIndex((s) => s <= Math.max(1, deviceRatio) + 0.01));
    this.level = this.top;
    this.changed = changed;
  }

  get ratio(): number {
    return STEPS[this.level];
  }

  /** Call with the time since the last frame in milliseconds. */
  frame(ms: number): void {
    // After a pause or a hidden tab the number means nothing.
    if (ms > 1000) { this.times.length = 0; return; }
    this.times.push(ms);
    if (this.times.length < 45) return;
    const typical = this.times.sort((a, b) => a - b)[Math.floor(this.times.length / 2)];
    this.times = [];
    if (typical > 27 && this.level > 0) {
      this.failed.set(this.level, (this.failed.get(this.level) ?? 0) + 1);
      this.level--;
      this.wait = 0;
      this.changed(this.ratio);
    } else if (typical < 17.5 && this.level < this.top && (this.failed.get(this.level + 1) ?? 0) < 2 && ++this.wait > 6) {
      this.level++;
      this.wait = 0;
      this.changed(this.ratio);
    }
  }
}
