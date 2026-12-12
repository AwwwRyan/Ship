// Live build view (design doc section 7): stored lines, then status, then live lines and statuses.
import { once } from 'node:events';
import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { LineEvent, Status, StatusEvent } from '@ship/shared';
import type { Ship } from '../server.js';
import { normalizeIp } from '../identity.js';
import { findRow, toPublic, type DeploymentRow } from './deployments.js';

export const STREAMS_PER_IP = 20; // D14
export const STREAMS_TOTAL = 100;
const KEEPALIVE_MS = 25_000;
const PAGE = 200;
/** Nothing more will happen on the stream; the client closes it on `done`. */
const DONE: Status[] = ['live', 'failed', 'departed', 'scuttled'];

export async function eventRoutes(app: FastifyInstance, { ship }: { ship: Ship }) {
  const { db, logbus } = ship;
  const perIp = new Map<string, number>();
  let total = 0;
  const open = new Set<ServerResponse>();
  // Open streams would keep server.close() waiting forever (a systemd restart, a test's close).
  app.addHook('preClose', async () => {
    for (const res of open) res.end(); // their 'close' runs the cleanup
  });

  const page = db.prepare(
    'SELECT seq, at, step, line AS text FROM build_logs WHERE deployment_id = ? AND seq > ? ORDER BY seq LIMIT ?',
  );
  const readRow = db.prepare('SELECT * FROM deployments WHERE id = ?');
  // Event ids are `<attempt>-<seq>`: a redeploy starts the log at 1 again (section 4.1). Attempts
  // are purged after 24 h, so an old live site may have none: 0.
  const attemptOf = db.prepare('SELECT max(id) id FROM build_attempts WHERE deployment_id = ?');
  const currentAttempt = (id: string) => (attemptOf.get(id) as { id: number | null }).id ?? 0;

  app.get<{ Params: { id: string } }>('/api/deployments/:id/events', async (req, reply) => {
    const { id } = findRow(ship, req.params.id); // 404 before the stream opens
    const ip = normalizeIp(req.ip); // per /64, like the limits (D9)
    if (total >= STREAMS_TOTAL || (perIp.get(ip) ?? 0) >= STREAMS_PER_IP) return reply.code(503).send();
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    total += 1;

    reply.hijack();
    const res = reply.raw;
    // Connection: close, so ending a stream (done, or shutdown) frees its socket too.
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'close' });

    const closed = new AbortController();
    let attempt = currentAttempt(id);
    const lastId = /^(\d+)-(\d+)$/.exec(String(req.headers['last-event-id'] ?? ''));
    // A Last-Event-ID from an earlier attempt (or an unknown form): send the whole log after a reset.
    const stale = req.headers['last-event-id'] !== undefined && Number(lastId?.[1]) !== attempt;
    let lastSeq = stale ? 0 : Number(lastId?.[2] ?? 0);
    let backlogDone = false;
    let restartPending = false;
    const pending: LineEvent[] = [];
    let lastStatus = '';

    // A line or change can arrive after the stream ended; writing then would emit an unhandled error.
    const send = (event: string, data: unknown, eventId?: string) =>
      !res.writableEnded &&
      res.write(`${eventId === undefined ? '' : `id: ${eventId}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const sendLine = (line: LineEvent) => {
      lastSeq = line.seq;
      return send('line', line, `${attempt}-${line.seq}`);
    };
    const restart = () => {
      attempt = currentAttempt(id);
      lastSeq = 0;
      send('reset', {});
    };
    const sendStatus = () => {
      if (closed.signal.aborted) return;
      const row = readRow.get(id) as DeploymentRow | undefined;
      if (!row) return finish(); // purged
      const status: Omit<StatusEvent, 'serverNow'> = toPublic(ship, row);
      if (ship.queue.waitingForMemory && status.queuePosition === 1) status.waiting = 'memory';
      const json = JSON.stringify(status);
      if (json === lastStatus) return;
      lastStatus = json;
      send('status', { ...status, serverNow: Date.now() });
      if (DONE.includes(row.status)) {
        send('done', { status: row.status });
        finish();
      }
    };

    const offLine = logbus.subscribe(id, (line) => {
      if (line === null) {
        // A redeploy started: what was sent so far belongs to the old log.
        pending.length = 0;
        if (backlogDone) restart();
        else restartPending = true;
      } else if (backlogDone) sendLine(line);
      else pending.push(line);
    });
    // Statuses wait for the stored lines: a `done` mid-backlog would close the stream short.
    const offChange = logbus.onChange(() => backlogDone && sendStatus());
    const keepalive = setInterval(() => !res.writableEnded && res.write(': keepalive\n\n'), KEEPALIVE_MS);
    open.add(res);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      open.delete(res);
      closed.abort();
      offLine();
      offChange();
      clearInterval(keepalive);
      total -= 1;
      const left = perIp.get(ip)! - 1;
      if (left) perIp.set(ip, left);
      else perIp.delete(ip);
    };
    function finish() {
      cleanup();
      res.end();
    }
    res.once('close', cleanup);
    res.on('error', () => {}); // a reset socket; 'close' follows and cleans up

    if (stale) send('reset', {});
    // Pages of stored lines, waiting for the socket to drain between them (an open
    // better-sqlite3 iterator would block every other query while we wait).
    for (;;) {
      const rows = page.all(id, lastSeq, PAGE) as LineEvent[];
      if (!rows.length) break;
      let flushed = true;
      for (const row of rows) flushed = sendLine(row);
      if (!flushed) await once(res, 'drain', { signal: closed.signal }).catch(() => {});
      if (closed.signal.aborted) return;
    }
    if (restartPending) restart();
    for (const line of pending) if (line.seq > lastSeq) sendLine(line);
    backlogDone = true;
    sendStatus();
  });
}
