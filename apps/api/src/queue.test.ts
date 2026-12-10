import { afterEach, describe, expect, it, vi } from 'vitest';
import { memAvailableMb, Queue, type QueueOptions } from './queue.js';

/** A queue whose jobs finish only when the test says so. */
function setup(opts: Partial<QueueOptions> = {}) {
  const started: string[] = [];
  const finish = new Map<string, () => void>();
  const queue = new Queue({
    run: (id) =>
      new Promise<void>((resolve) => {
        started.push(id);
        finish.set(id, resolve);
      }),
    isPaused: () => false,
    ...opts,
  });
  const end = async (id: string) => {
    finish.get(id)!();
    await new Promise((r) => setImmediate(r));
  };
  return { queue, started, end };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Queue', () => {
  it('runs one job at a time, in order', async () => {
    const { queue, started, end } = setup();
    queue.push('a');
    queue.push('b');
    queue.push('c');
    expect(started).toEqual(['a']);
    expect(queue.position('b')).toBe(1);
    expect(queue.position('c')).toBe(2);
    await end('a');
    expect(started).toEqual(['a', 'b']);
    expect(queue.position('c')).toBe(1);
  });

  it('starts the next job only after the run, cleanup included, settles', async () => {
    const { queue, started, end } = setup();
    queue.push('a');
    queue.push('b');
    queue.pump();
    expect(started).toEqual(['a']);
    await end('a');
    expect(started).toEqual(['a', 'b']);
  });

  it('puts demo jobs after other demo jobs but before the rest', () => {
    const { queue, started } = setup();
    queue.push('running');
    queue.push('x');
    queue.push('demo1', true);
    queue.push('y');
    queue.push('demo2', true);
    expect(started).toEqual(['running']);
    expect(['demo1', 'demo2', 'x', 'y'].map((id) => queue.position(id))).toEqual([1, 2, 3, 4]);
  });

  it('holds jobs while paused', async () => {
    let paused = true;
    const { queue, started } = setup({ isPaused: () => paused });
    queue.push('a');
    expect(started).toEqual([]);
    paused = false;
    queue.pump();
    expect(started).toEqual(['a']);
  });

  it('removes a scuttled queued job', async () => {
    const { queue, started, end } = setup();
    queue.push('a');
    queue.push('b');
    queue.push('c');
    expect(queue.remove('b')).toBe(true);
    expect(queue.remove('nope')).toBe(false);
    await end('a');
    expect(started).toEqual(['a', 'c']);
  });

  it('keeps going after a job throws', async () => {
    const started: string[] = [];
    const queue = new Queue({
      run: async (id) => {
        started.push(id);
        throw new Error('boom');
      },
      isPaused: () => false,
    });
    queue.push('a');
    queue.push('b');
    await new Promise((r) => setImmediate(r));
    expect(started).toEqual(['a', 'b']);
  });

  it('waits for memory, then starts when it frees (D19)', async () => {
    vi.useFakeTimers();
    let meminfo = 'MemTotal: 1000000 kB\nMemAvailable:   204800 kB\n';
    const changes: boolean[] = [];
    const { queue, started } = setup({
      memoryOk: () => (memAvailableMb(() => meminfo) ?? Infinity) >= 400,
      onChange: () => changes.push(queue.waitingForMemory),
    });
    queue.push('a');
    expect(started).toEqual([]);
    expect(queue.waitingForMemory).toBe(true);
    expect(queue.position('a')).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(started).toEqual([]);
    meminfo = 'MemAvailable:   614400 kB\n';
    await vi.advanceTimersByTimeAsync(5000);
    expect(started).toEqual(['a']);
    expect(queue.waitingForMemory).toBe(false);
    expect(changes).toContain(true);
  });

  it('fails the head job after the max memory wait, then gives the next a full wait (D19)', async () => {
    vi.useFakeTimers();
    const calls: [string, boolean][] = [];
    const queue = new Queue({
      run: async (id, lowMemory) => void calls.push([id, lowMemory]),
      isPaused: () => false,
      memoryOk: () => false,
      memoryMaxWaitMs: 180_000,
    });
    queue.push('a');
    queue.push('b');
    await vi.advanceTimersByTimeAsync(175_000);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual([['a', true]]);
    expect(queue.waitingForMemory).toBe(true);
    await vi.advanceTimersByTimeAsync(175_000);
    expect(calls).toEqual([['a', true]]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual([['a', true], ['b', true]]);
    queue.stop();
  });
});

describe('memAvailableMb', () => {
  it('reads MemAvailable in MB', () => {
    expect(memAvailableMb(() => 'MemFree: 1 kB\nMemAvailable:    524288 kB\n')).toBe(512);
  });

  it('returns null without /proc/meminfo', () => {
    expect(
      memAvailableMb(() => {
        throw new Error('ENOENT');
      }),
    ).toBeNull();
  });
});
