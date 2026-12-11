import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { testServer } from '../test/server.js';
import { STREAMS_PER_IP } from './events.js';

let server: Awaited<ReturnType<typeof testServer>>;
let base: string;
let n = 0;

beforeAll(async () => {
  server = await testServer();
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(server.app.server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

/** A row straight in the table; no queue job runs for it. */
function insert(status = 'building') {
  const id = `ev${'abcdefghjk'[Math.floor(++n / 10)]}${'abcdefghjk'[n % 10]}`; // ids skip 0, 1, i, l, o
  server.app.ship.db
    .prepare(
      `INSERT INTO deployments (id, label, source_type, source_ref, status, owner_ip_hash, manage_token_hash, created_at)
       VALUES (?, ?, 'zip', 'x.zip', ?, 'h', 'h', 0)`,
    )
    .run(id, `site-${id}`, status);
  return id;
}

interface Event {
  event: string;
  id?: string;
  data: Record<string, unknown>;
}

/** Opens the stream and collects parsed events; `until` decides when to stop reading. */
async function stream(id: string, initial: (events: Event[]) => boolean, headers: Record<string, string> = {}) {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/deployments/${id}/events`, { headers, signal: controller.signal });
  const events: Event[] = [];
  const s = { res, events, until: initial, next: async () => events, close: () => controller.abort() };
  if (res.status !== 200) {
    await res.arrayBuffer();
    return s;
  }
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  s.next = async () => {
    while (!s.until(events)) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop()!;
      for (const block of blocks) {
        const fields: Record<string, string> = Object.fromEntries(
          block
            .split('\n')
            .filter((l) => !l.startsWith(':'))
            .map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]),
        );
        if (fields.event) events.push({ event: fields.event, id: fields.id, data: JSON.parse(fields.data ?? '{}') });
      }
    }
    return events;
  };
  return s;
}

const write = (id: string, text: string) => server.app.ship.logbus.write(id, 'build', text);
/** A new build attempt for the row (as a redeploy adds); event ids start with its id. */
const attempt = (id: string) =>
  server.app.ship.db
    .prepare(`INSERT INTO build_attempts (deployment_id, owner_ip_hash, started_at) VALUES (?, 'h', 0)`)
    .run(id).lastInsertRowid;
const texts = (events: Event[]) => events.filter((e) => e.event === 'line').map((e) => e.data.text);
const has = (event: string) => (events: Event[]) => events.some((e) => e.event === event);

describe('GET /api/deployments/:id/events', () => {
  it('sends stored lines, then status, then live lines, statuses and done', async () => {
    const id = insert();
    write(id, 'one');
    write(id, 'two');
    const s = await stream(id, has('status'));
    const first = await s.next();
    expect(first.map((e) => e.event)).toEqual(['line', 'line', 'status']);
    expect(first[0]).toMatchObject({ id: '0-1', data: { seq: 1, step: 'build', text: 'one' } });
    expect(first[2]!.data).toMatchObject({ id, status: 'building', serverNow: expect.any(Number) });

    write(id, 'three');
    server.app.ship.db.prepare(`UPDATE deployments SET status = 'live' WHERE id = ?`).run(id);
    server.app.ship.logbus.changed();
    s.until = has('done');
    const all = await s.next();
    expect(all.slice(3).map((e) => e.event)).toEqual(['line', 'status', 'done']);
    expect(texts(all)).toEqual(['one', 'two', 'three']);
    expect(all.at(-1)!.data).toEqual({ status: 'live' });
    // Late events after the stream ended must not write to it (write-after-end would crash the API).
    write(id, 'late');
    server.app.ship.logbus.changed();
    await new Promise((r) => setTimeout(r, 50));
    s.close();
  });

  it('resumes after Last-Event-ID', async () => {
    const id = insert('failed');
    for (const t of ['a', 'b', 'c']) write(id, t);
    const events = await (await stream(id, () => false, { 'last-event-id': '0-2' })).next();
    expect(texts(events)).toEqual(['c']);
  });

  it('starts over with reset for an id from an earlier attempt, or one it cannot read', async () => {
    const id = insert('failed');
    write(id, 'a');
    const now = attempt(id); // a redeploy's attempt
    for (const last of ['0-1', '40']) {
      const events = await (await stream(id, () => false, { 'last-event-id': last })).next();
      expect(events[0]!.event).toBe('reset');
      expect(events[1]).toMatchObject({ event: 'line', id: `${now}-1` });
    }
  });

  it('sends reset when a redeploy starts the log over mid-stream', async () => {
    const id = insert();
    write(id, 'old run');
    const s = await stream(id, has('status'));
    await s.next();
    const now = attempt(id);
    server.app.ship.db.prepare('DELETE FROM build_logs WHERE deployment_id = ?').run(id);
    server.app.ship.logbus.reset(id);
    write(id, 'new run');
    s.until = (events) => texts(events).includes('new run');
    const events = await s.next();
    expect(events.map((e) => e.event)).toEqual(['line', 'status', 'reset', 'line']);
    expect(events.at(-1)).toMatchObject({ id: `${now}-1`, data: { seq: 1, text: 'new run' } });
    s.close();
  });

  it('refuses a 21st stream from one IP with 503', async () => {
    const id = insert();
    const open = await Promise.all(Array.from({ length: STREAMS_PER_IP }, () => stream(id, has('status'))));
    await Promise.all(open.map((s) => s.next()));
    const extra = await stream(id, () => true);
    expect(extra.res.status).toBe(503);
    open.forEach((s) => s.close());
  });

  it('404s an unknown id', async () => {
    const res = await fetch(`${base}/api/deployments/zzzz/events`);
    await res.arrayBuffer();
    expect(res.status).toBe(404);
  });
});
