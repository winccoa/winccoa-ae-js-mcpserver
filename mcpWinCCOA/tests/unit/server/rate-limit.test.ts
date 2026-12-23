/**
 * Unit tests for the HTTP rate limiter's 429 response.
 *
 * MCP clients parse every /mcp response as JSON-RPC. express-rate-limit's
 * default 429 body is plain text, so a client hitting the limit reported a JSON
 * parse error instead of "rate limited". The limiter now answers with a
 * JSON-RPC 2.0 error and keeps the Retry-After header.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// Must be set before importing the module: server.config.ts snapshots
// process.env at module load. A tiny limit keeps the test fast.
process.env.MCP_API_TOKEN = 'b'.repeat(64);
process.env.MCP_MODE = 'http';
process.env.MCP_DISABLE_AUTOSTART = 'true';
process.env.RATE_LIMIT_ENABLED = 'true';
process.env.RATE_LIMIT_MAX = '2';
process.env.RATE_LIMIT_WINDOW_MS = '60000';
delete process.env.TOOLS;

let app: any;
let RATE_LIMIT_ERROR_CODE: number;
let MAX_ECHOED_ID_LENGTH: number;
let server: any;
let url: string;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const mod = await import('../../../src/index_http.js');
  app = mod.app;
  RATE_LIMIT_ERROR_CODE = mod.RATE_LIMIT_ERROR_CODE;
  MAX_ECHOED_ID_LENGTH = mod.MAX_ECHOED_ID_LENGTH;
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(r => server.once('listening', () => r()));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
});

afterAll(() => {
  server?.close();
  warnSpy?.mockRestore();
});

const post = (body: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });

describe('rate limit response', () => {
  it('answers requests over the limit with a JSON-RPC error and Retry-After', async () => {
    // The first two count against the limit (they fail auth with 401, which
    // still counts); the third is over it.
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
    expect((await post({ jsonrpc: '2.0', id: 2, method: 'ping' })).status).toBe(401);

    const res = await post({ jsonrpc: '2.0', id: 'req-3', method: 'ping' });
    expect(res.status).toBe(429);
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);

    const retryAfter = Number(res.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);

    const json: any = await res.json();
    expect(json.jsonrpc).toBe('2.0');
    expect(json.id).toBe('req-3');
    expect(json.error.code).toBe(RATE_LIMIT_ERROR_CODE);
    expect(json.error.code).toBeGreaterThanOrEqual(-32099);
    expect(json.error.code).toBeLessThanOrEqual(-32000);
    expect(json.error.message).toContain('rate limit');
    expect(json.error.data).toEqual({ retryAfterSeconds: retryAfter, limit: 2, windowMs: 60000 });
    expect(json.error.message).toContain(`retry after ${retryAfter} s`);
  });

  it('uses id null for a batch', async () => {
    const res = await post([
      { jsonrpc: '2.0', id: 7, method: 'ping' },
      { jsonrpc: '2.0', id: 8, method: 'ping' }
    ]);
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).id).toBeNull();
  });

  it('uses id null for a notification', async () => {
    const res = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).id).toBeNull();
  });

  it('uses id null for an object id', async () => {
    const res = await post({ jsonrpc: '2.0', id: { a: 1 }, method: 'ping' });
    expect(res.status).toBe(429);
    expect(((await res.json()) as any).id).toBeNull();
  });

  it('echoes a string id up to the length limit and uses null above it', async () => {
    const atLimit = 'x'.repeat(MAX_ECHOED_ID_LENGTH);
    const ok = await post({ jsonrpc: '2.0', id: atLimit, method: 'ping' });
    expect(((await ok.json()) as any).id).toBe(atLimit);

    const tooLong = await post({ jsonrpc: '2.0', id: 'x'.repeat(MAX_ECHOED_ID_LENGTH + 1), method: 'ping' });
    expect(tooLong.status).toBe(429);
    expect(((await tooLong.json()) as any).id).toBeNull();
  });

  it.each(['GET', 'DELETE'])('answers a %s over the limit with a JSON-RPC error and id null', async (method) => {
    const res = await fetch(url, { method });
    expect(res.status).toBe(429);
    expect(res.headers.get('content-type')).toMatch(/^application\/json/);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    const json: any = await res.json();
    expect(json.error.code).toBe(RATE_LIMIT_ERROR_CODE);
    expect(json.id).toBeNull();
  });
});
