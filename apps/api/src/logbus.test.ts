import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOG_LINE_MAX_CHARS, LOG_MAX_LINES, type LineEvent } from '@ship/shared';
import { openDb, type Db } from './db.js';
import { LogBus } from './logbus.js';

let db: Db;
let bus: LogBus;

beforeEach(() => {
  db = openDb(':memory:');
  bus = new LogBus(db);
});

const stored = () =>
  db.prepare(`SELECT seq, step, line FROM build_logs WHERE deployment_id = 'a' ORDER BY seq`).all() as {
    seq: number;
    step: string;
    line: string;
  }[];

describe('LogBus', () => {
  it('removes ANSI codes and carriage returns', () => {
    bus.write('a', 'build', '\x1b[32m✓\x1b[39m built in 1.2s\r');
    expect(stored()).toEqual([{ seq: 1, step: 'build', line: '✓ built in 1.2s' }]);
  });

  it('cuts a 600-character line to 500', () => {
    bus.write('a', 'build', 'x'.repeat(600));
    expect(stored()[0]!.line).toHaveLength(LOG_LINE_MAX_CHARS);
  });

  it('keeps memory bounded on 10 MB without a newline', () => {
    const sink = bus.lines('a', 'build');
    const chunk = Buffer.alloc(64 * 1024, 'y');
    for (let i = 0; i < 160; i++) sink.write(chunk);
    sink.write('\nnext line\n');
    sink.end();
    const lines = stored();
    expect(lines).toHaveLength(2);
    expect(lines[0]!.line).toBe('y'.repeat(LOG_LINE_MAX_CHARS));
    expect(lines[1]!.line).toBe('next line');
  });

  it('splits chunks into lines, across chunk boundaries and multi-byte characters', () => {
    const sink = bus.lines('a', 'install');
    const text = Buffer.from('añ\nb');
    sink.write(text.subarray(0, 2)); // splits "ñ" in half
    sink.write(text.subarray(2));
    sink.write('c\n\ntail');
    sink.end();
    expect(stored().map((l) => l.line)).toEqual(['añ', 'bc', '', 'tail']);
  });

  it('maps each line of a sink, so docker CLI errors can be replaced', () => {
    const sink = bus.lines('a', 'build', (l) => (l.startsWith('docker: ') ? 'hidden' : l));
    sink.write('npm ERR! x\ndocker: Error response from daemon: /srv/ship/builds\n');
    sink.end();
    expect(stored().map((l) => l.line)).toEqual(['npm ERR! x', 'hidden']);
  });

  it('a sink drops output past the cap without splitting it', () => {
    for (let i = 0; i <= LOG_MAX_LINES; i++) bus.write('a', 'build', `line ${i}`);
    const sink = bus.lines('a', 'build');
    sink.write('\n'.repeat(100_000));
    sink.end();
    expect(stored()).toHaveLength(LOG_MAX_LINES + 1);
  });

  it('stores one truncation line after 2,000 lines and drops the rest', () => {
    for (let i = 0; i < LOG_MAX_LINES + 50; i++) bus.write('a', 'build', `line ${i}`);
    const lines = stored();
    expect(lines).toHaveLength(LOG_MAX_LINES + 1);
    expect(lines.at(-1)!.line).toMatch(/^Log truncated/);
  });

  it('sends lines to subscribers after storing them', () => {
    const seen: [LineEvent | null, number][] = [];
    const off = bus.subscribe('a', (line) => seen.push([line, stored().length]));
    bus.write('a', 'fetch', 'one');
    bus.write('b', 'fetch', 'other deployment');
    off();
    bus.write('a', 'fetch', 'after unsubscribe');
    expect(seen).toHaveLength(1);
    expect(seen[0]![0]).toMatchObject({ seq: 1, step: 'fetch', text: 'one' });
    expect(seen[0]![1]).toBe(1);
  });

  it('reset tells subscribers and numbers the next line from 1 once the stored log is gone', () => {
    const seen: (LineEvent | null)[] = [];
    bus.subscribe('r', (line) => seen.push(line));
    bus.write('r', 'fetch', 'old');
    bus.write('r', 'fetch', 'old 2');
    db.prepare(`DELETE FROM build_logs WHERE deployment_id = 'r'`).run();
    bus.reset('r');
    bus.write('r', 'fetch', 'new');
    expect(seen.map((l) => l && l.seq)).toEqual([1, 2, null, 1]);
  });

  it('continues the sequence from stored lines', () => {
    bus.write('a', 'fetch', 'one');
    const again = new LogBus(db);
    again.write('a', 'fetch', 'two');
    expect(stored().map((l) => l.seq)).toEqual([1, 2]);
  });

  describe('heartbeat', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('writes a line after every 15 s of quiet, and output resets the wait', () => {
      const beat = bus.heartbeat('a', 'install', 'installing');
      vi.advanceTimersByTime(14_000);
      expect(stored()).toEqual([]);
      vi.advanceTimersByTime(1_000);
      expect(stored()).toEqual([{ seq: 1, step: 'install', line: 'still installing… 15 s' }]);
      vi.advanceTimersByTime(10_000);
      beat.touch(); // output at 25 s
      vi.advanceTimersByTime(14_000);
      expect(stored()).toHaveLength(1);
      vi.advanceTimersByTime(1_000);
      expect(stored()[1]!.line).toBe('still installing… 40 s');
      beat.stop();
      vi.advanceTimersByTime(60_000);
      expect(stored()).toHaveLength(2);
    });
  });
});
