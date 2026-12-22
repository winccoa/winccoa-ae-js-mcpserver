/**
 * Unit tests for updating an existing alert (issue #45):
 *  - alarm-set refuses to change an alert with unacknowledged states unless acknowledge: true
 *  - acknowledge: true acknowledges before the alert is deactivated and changed
 *  - a failed update turns the previous alert back on
 *  - deactivation errors are reported (alarm-set and alarm-delete)
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { registerTools as registerAlarmSet } from '../../../src/tools/alarms/alarm_set.js';
import { registerTools as registerAlarmDelete } from '../../../src/tools/alarms/alarm_delete.js';
import { DpConfigType, DpeType } from '../../../src/types/winccoa/constants.js';

type Handler = (args: any) => Promise<{ content: Array<{ type: string; text: string }> }>;

const DPE = 'System1:Test.Value';

interface SetupOptions {
  /** _alert_hdl.._type of the existing config */
  alertType?: number;
  /** _alert_hdl.._ack_possible */
  ackPossible?: boolean;
  /** Make dpSetWait fail for calls whose first attribute matches */
  failOn?: (attribute: string, value: unknown) => Error | undefined;
}

/** Register the tools against a mock manager; record every dpSetWait as [attribute, value] pairs */
function setup(options: SetupOptions = {}) {
  const writes: Array<[string, unknown]> = [];
  const winccoa = {
    dpExists: vi.fn().mockReturnValue(true),
    dpElementType: vi.fn().mockReturnValue(DpeType.DPEL_FLOAT),
    dpGet: vi.fn(async (attribute: string) => {
      if (attribute.endsWith(':_alert_hdl.._type')) {
        return options.alertType ?? DpConfigType.DPCONFIG_ALERT_NONBINARYSIGNAL;
      }
      if (attribute.endsWith(':_alert_hdl.._ack_possible')) {
        return options.ackPossible ?? false;
      }
      return null;
    }),
    dpSetWait: vi.fn(async (attributes: string | string[], values: unknown) => {
      const list = Array.isArray(attributes) ? attributes : [attributes];
      const vals = Array.isArray(attributes) ? (values as unknown[]) : [values];
      const error = options.failOn?.(list[0]!, vals[0]);
      if (error) throw error;
      list.forEach((a, i) => writes.push([a, vals[i]]));
      return true;
    })
  };
  const tools = new Map<string, Handler>();
  const server = {
    tool(name: string, _description: string, _schema: unknown, handler: Handler) {
      tools.set(name, handler);
    }
  };
  const context = { winccoa } as any;
  registerAlarmSet(server, context);
  registerAlarmDelete(server, context);
  const call = async (name: string, args: any) => {
    const result = await tools.get(name)!(args);
    return JSON.parse(result.content[0]!.text);
  };
  return { winccoa, writes, call };
}

/** Attributes written, without the DPE prefix */
const attrs = (writes: Array<[string, unknown]>) => writes.map(([a]) => a.replace(`${DPE}:`, ''));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const forceConfig = { dpe: DPE, direction: 'ASC', thresholds: [80], force: true };

describe('alarm-set on an alert with unacknowledged states', () => {
  it('refuses without acknowledge and writes nothing', async () => {
    const { writes, call } = setup({ ackPossible: true });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('has unacknowledged states; acknowledge first or pass acknowledge: true');
    expect(result.message).toContain('not changed');
    expect(writes).toEqual([]);
  });

  it('does not acknowledge under force alone, also when the config is a JSON string', async () => {
    const { writes, call } = setup({ ackPossible: true });
    const result = await call('alarm-set', { config: JSON.stringify(forceConfig) });

    expect(result.error).toBe(true);
    expect(attrs(writes)).not.toContain('_alert_hdl.._ack');
  });

  it('acknowledges first with acknowledge: true, then deactivates and changes the alert', async () => {
    const { writes, call } = setup({ ackPossible: true });
    const result = await call('alarm-set', { config: { ...forceConfig, acknowledge: true } });

    expect(result.success).toBe(true);
    const order = attrs(writes);
    expect(order[0]).toBe('_alert_hdl.._ack');
    expect(writes[0]![1]).toBe(1); // DPATTR_ACKTYPE_SINGLE
    expect(order[1]).toBe('_alert_hdl.._active');
    expect(writes[1]![1]).toBe(false);
    expect(order.indexOf('_alert_hdl.._type')).toBeGreaterThan(1);
  });

  it('does not acknowledge when nothing is pending, even with acknowledge: true', async () => {
    const { writes, call } = setup({ ackPossible: false });
    const result = await call('alarm-set', { config: { ...forceConfig, acknowledge: true } });

    expect(result.success).toBe(true);
    expect(attrs(writes)).not.toContain('_alert_hdl.._ack');
  });

  it('does not check acknowledgement for an element without an alert', async () => {
    const { winccoa, writes, call } = setup({ alertType: DpConfigType.DPCONFIG_NONE, ackPossible: true });
    const result = await call('alarm-set', { config: { dpe: DPE, direction: 'ASC', thresholds: [80] } });

    expect(result.success).toBe(true);
    expect(winccoa.dpGet).not.toHaveBeenCalledWith(`${DPE}:_alert_hdl.._ack_possible`);
    expect(attrs(writes)).not.toContain('_alert_hdl.._ack');
  });
});

describe('alarm-set when the update fails', () => {
  const typeChangeFailed = (attribute: string) =>
    attribute.endsWith(':_alert_hdl.._type') ? new Error('31, Config type change failed') : undefined;

  it('turns the previous alert back on and says so', async () => {
    const { writes, call } = setup({ failOn: typeChangeFailed });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('Config type change failed');
    expect(result.message).toContain(`Alert handling for ${DPE} was turned back on`);
    expect(writes.at(-1)).toEqual([`${DPE}:_alert_hdl.._active`, true]);
  });

  it('reports when turning the alert back on fails too', async () => {
    const { call } = setup({
      failOn: (attribute, value) =>
        typeChangeFailed(attribute) ??
        (attribute.endsWith(':_alert_hdl.._active') && value === true ? new Error('no write access') : undefined)
    });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('Re-activating the previous alert also failed (no write access)');
    expect(result.message).toContain('has no active alert handling');
  });

  it('reports a failed deactivation instead of continuing, and changes nothing', async () => {
    const { writes, call } = setup({
      failOn: (attribute, value) =>
        attribute.endsWith(':_alert_hdl.._active') && value === false ? new Error('no write access') : undefined
    });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain(`Failed to deactivate alert for ${DPE}: no write access`);
    expect(writes).toEqual([]);
  });
});

describe('alarm-delete', () => {
  it('acknowledges, deactivates and deletes', async () => {
    const { writes, call } = setup();
    const result = await call('alarm-delete', { dpe: DPE });

    expect(result.success).toBe(true);
    expect(attrs(writes)).toEqual(['_alert_hdl.._ack', '_alert_hdl.._active', '_alert_hdl.._type']);
  });

  it('reports the cause of a failed deactivation', async () => {
    const { writes, call } = setup({
      failOn: (attribute, value) =>
        attribute.endsWith(':_alert_hdl.._active') && value === false ? new Error('no write access') : undefined
    });
    const result = await call('alarm-delete', { dpe: DPE });

    expect(result.error).toBe(true);
    expect(result.message).toContain(`Failed to deactivate alert for ${DPE}: no write access`);
    expect(attrs(writes)).not.toContain('_alert_hdl.._type');
  });
});
