import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CreateDeploymentResponse, PublicDeployment, StatusResponse } from '@ship/shared';
import { makeZip } from '../test/makeZip.js';
import { APP_ORIGIN, fixtureEntries, multipart, testServer } from '../test/server.js';

let server: Awaited<ReturnType<typeof testServer>>;
beforeAll(async () => {
  server = await testServer({ adminToken: 'admin-secret' });
});
afterAll(() => server.close());

const admin = (method: 'GET' | 'POST' | 'DELETE', url: string, token = 'admin-secret') =>
  server.app.inject({ method, url, headers: { authorization: `Bearer ${token}` } });

function upload(ip: string) {
  const body = multipart([
    { name: 'name', value: 'admin-test' },
    { name: 'file', filename: 'static.zip', data: makeZip(fixtureEntries('static')) },
  ]);
  return server.app.inject({ method: 'POST', url: '/api/deployments/upload', remoteAddress: ip, payload: body.payload, headers: { ...body.headers, origin: APP_ORIGIN } });
}
const status = () => server.app.inject({ method: 'GET', url: '/api/status' }).then((r) => r.json<StatusResponse>());

describe('admin API (SPEC 11)', () => {
  it('answers 401 to a wrong or missing bearer token, on every admin route', async () => {
    for (const [method, url] of [
      ['POST', '/api/admin/pause'],
      ['POST', '/api/admin/resume'],
      ['GET', '/api/admin/deployments'],
      ['DELETE', '/api/admin/deployments/abcd'],
    ] as const) {
      expect((await admin(method, url, 'wrong')).statusCode).toBe(401);
      expect((await server.app.inject({ method, url })).statusCode).toBe(401);
    }
  });

  it('pauses: new shipments are refused and a queued job waits; resume starts it', async () => {
    const { db, queue } = server.app.ship;
    expect((await admin('POST', '/api/admin/pause')).json()).toEqual({ paused: true });
    expect((await status()).paused).toBe(true);
    expect((await upload('10.9.0.1')).json().error.code).toBe('PAUSED');

    // A job admitted before the pause (its zip is gone, so once it runs it fails at fetch).
    db.prepare(
      `INSERT INTO deployments (id, label, source_type, source_ref, status, owner_ip_hash, manage_token_hash, created_at)
       VALUES ('pqqq', 'held-pqqq', 'zip', 'x.zip', 'queued', 'h', 'h', 0)`,
    ).run();
    queue.push('pqqq');
    await new Promise((r) => setTimeout(r, 50));
    expect(queue.running).toBeNull();
    expect(queue.position('pqqq')).toBe(1);

    expect((await admin('POST', '/api/admin/resume')).json()).toEqual({ paused: false });
    for (let i = 0; i < 200 && (queue.running !== null || queue.length); i++) await new Promise((r) => setTimeout(r, 20));
    const ran = (await admin('GET', '/api/admin/deployments')).json<PublicDeployment[]>().find((d) => d.id === 'pqqq');
    expect(ran?.status).toBe('failed');
    expect((await status()).paused).toBe(false);
  });

  it('lists deployments and scuttles any of them', async () => {
    const created = (await upload('10.9.0.3')).json<CreateDeploymentResponse>();
    for (let i = 0; i < 200 && server.app.ship.queue.running !== null; i++) await new Promise((r) => setTimeout(r, 20));
    const list = (await admin('GET', '/api/admin/deployments')).json<PublicDeployment[]>();
    expect(list[0]).toMatchObject({ id: created.id, status: 'live' });

    const res = await admin('DELETE', `/api/admin/deployments/${created.id}`);
    expect(res.json<PublicDeployment>()).toMatchObject({ id: created.id, status: 'scuttled' });
    const site = await server.app.inject({ method: 'GET', url: '/', headers: { host: `${created.label}.ship.localhost:3001` } });
    expect(site.statusCode).toBe(404);
    expect((await admin('DELETE', '/api/admin/deployments/zzzz')).statusCode).toBe(404);
  });
});

describe('admin API without ADMIN_TOKEN', () => {
  it('does not exist (404)', async () => {
    const plain = await testServer();
    try {
      const res = await plain.app.inject({ method: 'POST', url: '/api/admin/pause', headers: { authorization: 'Bearer anything' } });
      expect(res.statusCode).toBe(404);
    } finally {
      await plain.close();
    }
  });
});
