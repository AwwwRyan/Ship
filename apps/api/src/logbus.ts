// Every build log rule in one place (D18, design doc section 7).
import { EventEmitter } from 'node:events';
import { StringDecoder } from 'node:string_decoder';
import { stripVTControlCharacters } from 'node:util';
import { LOG_LINE_MAX_CHARS, LOG_MAX_LINES, type LineEvent, type Step } from '@ship/shared';
import type { Db } from './db.js';

// Raw characters kept per line before ANSI codes are stripped; the rest of a longer line is dropped.
const RAW_LINE_MAX = LOG_LINE_MAX_CHARS * 2;
// Not a deployment id (ids are 4 characters), so it can share the emitter.
const CHANGED = 'changed';
// A silent step gets one heartbeat line per this much quiet.
export const HEARTBEAT_MS = 15_000;
const TRUNCATED = 'Log truncated: later output is not shown.';

export class LogBus {
  private readonly events = new EventEmitter();
  private readonly counts = new Map<string, number>();

  constructor(private readonly db: Db) {
    this.events.setMaxListeners(0);
  }

  /** Stores one line, then sends it to subscribers. Past the line cap, lines are dropped. */
  write(id: string, step: Step, text: string) {
    let seq = this.counts.get(id) ?? this.lastSeq(id);
    if (seq > LOG_MAX_LINES) return;
    seq += 1;
    let line = stripVTControlCharacters(text).replace(/\r/g, '').slice(0, LOG_LINE_MAX_CHARS);
    if (seq > LOG_MAX_LINES) line = TRUNCATED;
    this.counts.set(id, seq);
    const event: LineEvent = { seq, at: Date.now(), step, text: line };
    this.db
      .prepare('INSERT INTO build_logs (deployment_id, seq, at, step, line) VALUES (?, ?, ?, ?, ?)')
      .run(id, event.seq, event.at, step, event.text);
    this.events.emit(id, event);
  }

  /**
   * A sink for raw process output: splits it into lines with a bounded buffer, so output
   * without newlines can't grow memory. Call the returned `end` when the stream closes.
   */
  lines(id: string, step: Step, map: (line: string) => string = (line) => line) {
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let overflow = false;
    const push = (text: string) => {
      // Past the cap every line is dropped anyway; don't split a flood of newlines to find that out.
      if ((this.counts.get(id) ?? 0) > LOG_MAX_LINES) return;
      const parts = text.split('\n');
      parts.forEach((part, i) => {
        if (!overflow) {
          buffer += part.slice(0, RAW_LINE_MAX - buffer.length);
          overflow = buffer.length >= RAW_LINE_MAX;
        }
        if (i < parts.length - 1) {
          this.write(id, step, map(buffer));
          buffer = '';
          overflow = false;
        }
      });
    };
    return {
      write: (chunk: Buffer | string) => push(typeof chunk === 'string' ? chunk : decoder.write(chunk)),
      end: () => {
        push(decoder.end());
        if (buffer) this.write(id, step, map(buffer));
        buffer = '';
      },
    };
  }

  /** `fn(null)` means the log started over (a redeploy, section 4.1). */
  subscribe(id: string, fn: (line: LineEvent | null) => void): () => void {
    this.events.on(id, fn);
    return () => this.events.off(id, fn);
  }

  /** A redeploy deleted the stored log: numbering starts at 1 again, and subscribers start over. */
  reset(id: string) {
    this.counts.delete(id);
    this.events.emit(id, null);
  }

  /**
   * While a long step prints nothing, writes "still <verb>… <n> s" after every 15 s of quiet.
   * A normal stored line, so /d/:id shows it and the line cap counts it. `touch` on output.
   */
  heartbeat(id: string, step: Step, verb: string) {
    const start = Date.now();
    let last = start;
    const timer = setInterval(() => {
      const now = Date.now();
      if (now - last < HEARTBEAT_MS) return;
      last = now;
      this.write(id, step, `still ${verb}… ${Math.round((now - start) / 1000)} s`);
    }, 1000);
    return {
      touch: () => {
        last = Date.now();
      },
      stop: () => clearInterval(timer),
    };
  }

  /** Something about some deployment changed (status, queue positions); streams re-read their row. */
  changed() {
    this.events.emit(CHANGED);
  }

  onChange(fn: () => void): () => void {
    this.events.on(CHANGED, fn);
    return () => this.events.off(CHANGED, fn);
  }

  /** Forgets the in-memory line count once a run ends. */
  done(id: string) {
    this.counts.delete(id);
  }

  private lastSeq(id: string): number {
    const row = this.db
      .prepare('SELECT max(seq) seq FROM build_logs WHERE deployment_id = ?')
      .get(id) as { seq: number | null };
    return row.seq ?? 0;
  }
}
