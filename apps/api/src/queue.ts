// In-process build queue: one running, the rest waiting (design doc section 3).
import { readFileSync } from 'node:fs';

export interface QueueOptions {
  /** Runs one job, cleanup included; the next job starts only after it settles. */
  /** `lowMemory`: the memory wait ran out (D19); run must fail the job without building. */
  run: (id: string, lowMemory: boolean) => Promise<void>;
  isPaused: () => boolean;
  /** False while the server is short of memory (D19); the head job stays queued. */
  memoryOk?: () => boolean;
  /** Called whenever positions, the running job or the memory wait change. */
  onChange?: () => void;
  memoryRetryMs?: number;
  /** Longest a job waits for memory before it is failed (D19), so the queue never blocks forever. */
  memoryMaxWaitMs?: number;
}

export class Queue {
  private waiting: string[] = [];
  private demo = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  running: string | null = null;
  waitingForMemory = false;
  private memoryWaitStart = 0;

  constructor(private readonly opts: QueueOptions) {}

  /** Demo jobs go after other demo jobs but before every other job (D13). */
  push(id: string, isDemo = false) {
    if (isDemo) {
      this.demo.add(id);
      const firstOther = this.waiting.findIndex((w) => !this.demo.has(w));
      this.waiting.splice(firstOther === -1 ? this.waiting.length : firstOther, 0, id);
    } else {
      this.waiting.push(id);
    }
    this.changed();
    this.pump();
  }

  remove(id: string): boolean {
    const i = this.waiting.indexOf(id);
    if (i === -1) return false;
    this.waiting.splice(i, 1);
    this.demo.delete(id);
    if (i === 0) this.waitingForMemory = false; // the next head gets its own full wait
    this.changed();
    return true;
  }

  /** 1-based position among waiting jobs, or null. */
  position(id: string): number | null {
    const i = this.waiting.indexOf(id);
    return i === -1 ? null : i + 1;
  }

  get length() {
    return this.waiting.length;
  }

  pump() {
    if (this.running || this.timer || !this.waiting.length || this.opts.isPaused()) return;
    let lowMemory = false;
    if (this.opts.memoryOk && !this.opts.memoryOk()) {
      if (!this.waitingForMemory) {
        this.waitingForMemory = true;
        this.memoryWaitStart = Date.now();
        this.changed();
      }
      if (Date.now() - this.memoryWaitStart < (this.opts.memoryMaxWaitMs ?? Infinity)) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.pump();
        }, this.opts.memoryRetryMs ?? 5000);
        return;
      }
      lowMemory = true;
    }
    this.waitingForMemory = false;
    const id = this.waiting.shift()!;
    this.demo.delete(id);
    this.running = id;
    this.changed();
    this.opts
      .run(id, lowMemory)
      .catch(() => {}) // run() records its own failures
      .finally(() => {
        this.running = null;
        this.changed();
        this.pump();
      });
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private changed() {
    this.opts.onChange?.();
  }
}

/** `MemAvailable` in MB from /proc/meminfo (Linux), or null where there is none. */
export function memAvailableMb(read = () => readFileSync('/proc/meminfo', 'utf8')): number | null {
  try {
    const kb = /^MemAvailable:\s+(\d+) kB/m.exec(read())?.[1];
    return kb ? Number(kb) / 1024 : null;
  } catch {
    return null;
  }
}
