/**
 * Unit tests for common-set: single item (unchanged) and batch input,
 * using a mocked WinCC OA manager.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../../../src/tools/common/common_set.js';

type Handler = (args: any) => Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }>;

function mockManager() {
  return {
    dpExists: vi.fn().mockReturnValue(true),
    dpSetDescription: vi.fn().mockResolvedValue(true),
    dpSetAlias: vi.fn().mockResolvedValue(true),
    dpSetFormat: vi.fn().mockResolvedValue(true),
    dpSetUnit: vi.fn().mockResolvedValue(true)
  };
}

function setup() {
  const winccoa = mockManager();
  let handler: Handler | undefined;
  const server = {
    tool(_name: string, _description: string, _schema: unknown, h: Handler) {
      handler = h;
    }
  };
  registerTools(server, { winccoa } as any);
  return {
    winccoa,
    call: async (config: unknown) => {
      const result = await handler!({ config });
      expect(result.content).toHaveLength(1);
      const body = JSON.parse(result.content[0]!.text);
      // this repo marks tool errors with error: true in the body
      return { isError: body.error === true, body };
    }
  };
}

let env: ReturnType<typeof setup>;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  env = setup();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('common-set single item', () => {
  it('keeps the existing response shape', async () => {
    const r = await env.call({ dpe: 'System1:T.', description: 'Temp', unit: '°C' });
    expect(r.isError).toBe(false);
    expect(r.body.data).toEqual({
      dpe: 'System1:T.',
      message: 'Common config attributes set successfully',
      setAttributes: ['description', 'unit']
    });
    expect(env.winccoa.dpSetDescription).toHaveBeenCalledWith('System1:T.', 'Temp');
    expect(env.winccoa.dpSetUnit).toHaveBeenCalledWith('System1:T.', '°C');
  });

  it('still accepts a single item as a JSON string', async () => {
    const r = await env.call(JSON.stringify({ dpe: 'System1:T.', alias: 'T1' }));
    expect(r.isError).toBe(false);
    expect(r.body.data.setAttributes).toEqual(['alias']);
  });

  it('returns an error for a missing DPE', async () => {
    env.winccoa.dpExists.mockReturnValue(false);
    const r = await env.call({ dpe: 'System1:Nope.', unit: 'x' });
    expect(r.isError).toBe(true);
    expect(r.body.message).toMatch(/does not exist/);
  });
});

describe('common-set batch', () => {
  it('sets every item and reports one result per item', async () => {
    const r = await env.call([
      { dpe: 'System1:P1.speed', description: 'Pump 1', unit: 'rpm' },
      { dpe: 'System1:P2.speed', format: '%5.1f' }
    ]);
    expect(r.isError).toBe(false);
    expect(r.body.data).toEqual({
      total: 2,
      succeeded: 2,
      failed: 0,
      results: [
        { dpe: 'System1:P1.speed', success: true, setAttributes: ['description', 'unit'] },
        { dpe: 'System1:P2.speed', success: true, setAttributes: ['format'] }
      ]
    });
    expect(env.winccoa.dpSetUnit).toHaveBeenCalledTimes(1);
    expect(env.winccoa.dpSetFormat).toHaveBeenCalledWith('System1:P2.speed', '%5.1f');
  });

  it('continues after a failing item and reports partial failure', async () => {
    env.winccoa.dpExists.mockImplementation((dpe: string) => dpe !== 'System1:Missing.');
    env.winccoa.dpSetUnit.mockImplementation(async (dpe: string) => {
      if (dpe === 'System1:Bad.') throw new Error('unit rejected');
      return true;
    });
    const r = await env.call([
      { dpe: 'System1:A.', unit: 'bar' },
      { dpe: 'System1:Missing.', unit: 'bar' },
      { dpe: 'System1:Bad.', description: 'Bad', unit: 'bar' },
      { dpe: 'System1:NoAttr.' },
      { dpe: 'System1:B.', unit: 'bar' }
    ]);
    expect(r.isError).toBe(false);
    expect(r.body.message).toBe('3 of 5 items failed; see results');
    expect(r.body.data.total).toBe(5);
    expect(r.body.data.succeeded).toBe(2);
    expect(r.body.data.failed).toBe(3);
    const [a, missing, bad, noAttr, b] = r.body.data.results;
    expect(a).toEqual({ dpe: 'System1:A.', success: true, setAttributes: ['unit'] });
    expect(missing.success).toBe(false);
    expect(missing.error).toMatch(/does not exist/);
    expect(bad.success).toBe(false);
    // the description was set before the unit failed; the error says so
    expect(bad.error).toMatch(/successfully set: description.*unit rejected/);
    expect(noAttr.success).toBe(false);
    expect(noAttr.error).toMatch(/At least one attribute/);
    expect(b).toEqual({ dpe: 'System1:B.', success: true, setAttributes: ['unit'] });
  });

  it('returns an error with all results when every item fails', async () => {
    env.winccoa.dpExists.mockReturnValue(false);
    const r = await env.call([
      { dpe: 'System1:X.', unit: 'a' },
      { dpe: 'System1:Y.', unit: 'b' }
    ]);
    expect(r.isError).toBe(true);
    expect(r.body.message).toBe('Failed to set common config: all 2 items failed');
    expect(r.body.failed).toBe(2);
    expect(r.body.results).toHaveLength(2);
  });

  it('rejects a batch passed as a JSON string', async () => {
    const r = await env.call(JSON.stringify([{ dpe: 'System1:A.', unit: 'bar' }]));
    expect(r.isError).toBe(true);
    expect(r.body.message).toMatch(/not as a string/);
    expect(env.winccoa.dpSetUnit).not.toHaveBeenCalled();
  });
});

describe('common-set batch and MCP_MAX_TOOL_INPUT_ELEMENTS', () => {
  async function callThroughServer(limit: number, count: number) {
    const server = new McpServer({ name: 't', version: '1' }, { maxToolInputElements: limit });
    const winccoa = mockManager();
    registerTools(server, { winccoa } as any);
    const client = new Client({ name: 'c', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    try {
      const result: any = await client.callTool({
        name: 'common-set',
        arguments: {
          config: Array.from({ length: count }, (_, i) => ({ dpe: `System1:T${i}.`, unit: 'bar' }))
        }
      });
      return { result, winccoa };
    } finally {
      await client.close();
    }
  }

  // elements = "config" key + one array entry per item + 2 keys per item
  it('accepts a batch exactly at the limit', async () => {
    const { result, winccoa } = await callThroughServer(1 + 3 * 10, 10);
    expect(result.isError).toBeFalsy();
    expect(winccoa.dpSetUnit).toHaveBeenCalledTimes(10);
  });

  it('rejects a batch over the limit before any item is set', async () => {
    const { result, winccoa } = await callThroughServer(1 + 3 * 10, 11);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/maximum of 31 elements/);
    expect(winccoa.dpSetUnit).not.toHaveBeenCalled();
  });
});
