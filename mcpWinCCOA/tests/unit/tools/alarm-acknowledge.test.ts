/**
 * Unit tests for updating an existing alert (issue #45):
 *  - alarm-set refuses to change an alert with unacknowledged states unless acknowledge: true
 *  - acknowledge: true acknowledges before the alert is deactivated and changed
 *  - a failed update turns the previous alert back on
 *  - deactivation errors are reported (alarm-set and alarm-delete)
 *  - states still pending after one acknowledgement stop the update (came/went acknowledged separately)
 *  - a failure after the new _type was written is reported as an incomplete configuration
 *  - an alert in alarm whose class acknowledges CAME and WENT separately is refused before acknowledging
 *  - a failure of only the final activation is reported as such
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
  /** _alert_hdl.._ack_possible once _alert_hdl.._ack was written (default false) */
  ackPossibleAfterAck?: boolean;
  /** _alert_hdl.._act_state (default 0, no alarm) */
  actState?: number;
  /** _alert_hdl.._act_range (default 2) */
  actRange?: number;
  /** Class of the active range (default 'System1:alert.') */
  alertClass?: string;
  /** _alert_class.._ack_type of that class (default 3, CAME or WENT) */
  classAckType?: number;
  /** Make dpSetWait fail for calls whose first attribute matches */
  failOn?: (attribute: string, value: unknown) => Error | undefined;
}

/** Register the tools against a mock manager; record every dpSetWait as [attribute, value] pairs */
function setup(options: SetupOptions = {}) {
  const writes: Array<[string, unknown]> = [];
  const acknowledged = () => writes.some(([a]) => a.endsWith(':_alert_hdl.._ack'));
  const winccoa = {
    dpExists: vi.fn().mockReturnValue(true),
    dpElementType: vi.fn().mockReturnValue(DpeType.DPEL_FLOAT),
    dpGet: vi.fn(async (attribute: string) => {
      if (attribute.endsWith(':_alert_hdl.._type')) {
        return options.alertType ?? DpConfigType.DPCONFIG_ALERT_NONBINARYSIGNAL;
      }
      if (attribute.endsWith(':_alert_hdl.._ack_possible')) {
        return acknowledged() ? (options.ackPossibleAfterAck ?? false) : (options.ackPossible ?? false);
      }
      if (attribute.endsWith(':_alert_hdl.._act_state')) return options.actState ?? 0;
      if (attribute.endsWith(':_alert_hdl.._act_range')) return options.actRange ?? 2;
      if (attribute === `${DPE}:_alert_hdl.${options.actRange ?? 2}._class` || attribute === `${DPE}:_alert_hdl.._class`) {
        return options.alertClass ?? 'System1:alert.';
      }
      if (attribute.endsWith(':_alert_class.._ack_type')) return options.classAckType ?? 3;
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

  it('stops when states are still pending after one acknowledgement, and leaves the alert active', async () => {
    const { writes, call } = setup({ ackPossible: true, ackPossibleAfterAck: true });
    const result = await call('alarm-set', { config: { ...forceConfig, acknowledge: true } });

    expect(result.error).toBe(true);
    expect(result.message).toContain('still has unacknowledged states after one acknowledgement');
    expect(result.message).toContain('CAME and WENT separately');
    expect(result.message).toContain('The existing alert was not changed');
    // Only the acknowledgement was written: no deactivation, no type change
    expect(attrs(writes)).toEqual(['_alert_hdl.._ack']);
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

describe('alert in alarm with a class that acknowledges CAME and WENT separately', () => {
  const separate = { alertClass: 'System1:sepack.', classAckType: 4 };

  it('alarm-set refuses before acknowledging while CAME is unacknowledged, and writes nothing', async () => {
    const { winccoa, writes, call } = setup({ ...separate, actState: 1, ackPossible: true });
    const result = await call('alarm-set', { config: { ...forceConfig, acknowledge: true } });

    expect(result.error).toBe(true);
    expect(result.message).toContain('is in alarm and its alert class (System1:sepack.) acknowledges CAME and WENT separately');
    expect(result.message).toContain('Nothing was acknowledged or changed');
    expect(writes).toEqual([]);
    expect(winccoa.dpGet).toHaveBeenCalledWith(`${DPE}:_alert_hdl.2._class`);
    expect(winccoa.dpGet).toHaveBeenCalledWith('System1:sepack.:_alert_class.._ack_type');
  });

  it('alarm-set refuses while CAME is acknowledged and the value is still in alarm (_ack_possible false)', async () => {
    const { writes, call } = setup({ ...separate, actState: 2, ackPossible: false });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('refuses to change the alert until the alarm has gone');
    expect(writes).toEqual([]);
  });

  it('reads the class of the active range', async () => {
    const { winccoa, call } = setup({ ...separate, actState: 2, actRange: 3 });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(winccoa.dpGet).toHaveBeenCalledWith(`${DPE}:_alert_hdl.3._class`);
  });

  it('reads _alert_hdl.._class for a binary alert', async () => {
    const { winccoa, call } = setup({
      ...separate,
      actState: 2,
      alertType: DpConfigType.DPCONFIG_ALERT_BINARYSIGNAL
    });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(winccoa.dpGet).toHaveBeenCalledWith(`${DPE}:_alert_hdl.._class`);
  });

  it('alarm-set goes ahead once the alarm has gone (CAME and WENT pending): one acknowledgement is enough', async () => {
    const { writes, call } = setup({ ...separate, actState: 4, ackPossible: true });
    const result = await call('alarm-set', { config: { ...forceConfig, acknowledge: true } });

    expect(result.success).toBe(true);
    expect(attrs(writes)[0]).toBe('_alert_hdl.._ack');
  });

  it('alarm-set goes ahead for an alert in alarm whose class does not acknowledge separately', async () => {
    const { writes, call } = setup({ actState: 1, ackPossible: true, classAckType: 3 });
    const result = await call('alarm-set', { config: { ...forceConfig, acknowledge: true } });

    expect(result.success).toBe(true);
    expect(attrs(writes)[0]).toBe('_alert_hdl.._ack');
  });

  it('alarm-set goes ahead when the class cannot be read (the update reports its own errors)', async () => {
    const { winccoa, call } = setup({ ...separate, actState: 2 });
    const dpGet = winccoa.dpGet.getMockImplementation()!;
    winccoa.dpGet.mockImplementation(async (attribute: string) => {
      if (attribute.endsWith(':_alert_class.._ack_type')) throw new Error('no read access');
      return dpGet(attribute);
    });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.success).toBe(true);
  });

  it('alarm-delete refuses before acknowledging, and writes nothing', async () => {
    const { writes, call } = setup({ ...separate, actState: 1, ackPossible: true });
    const result = await call('alarm-delete', { dpe: DPE });

    expect(result.error).toBe(true);
    expect(result.message).toContain('refuses to delete the alert until the alarm has gone');
    expect(result.message).toContain('Nothing was acknowledged or deleted');
    expect(writes).toEqual([]);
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
    expect(result.message).toContain('The previous alert configuration was not changed');
    expect(result.message).toContain(`alert handling for ${DPE} was turned back on`);
    expect(result.message).not.toContain('incomplete');
    expect(writes.at(-1)).toEqual([`${DPE}:_alert_hdl.._active`, true]);
  });

  const rangesFailed = (attribute: string) =>
    attribute.endsWith(':_alert_hdl.1._type') ? new Error('range write failed') : undefined;

  it('says the re-activated alert is incomplete when the new type was already written', async () => {
    const { writes, call } = setup({ failOn: rangesFailed });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('range write failed');
    expect(result.message).toContain(
      'The new alert type was written but the ranges failed; the alert was re-activated with an incomplete configuration, check it'
    );
    expect(result.message).not.toContain('previous alert configuration was not changed');
    expect(attrs(writes)).toContain('_alert_hdl.._type');
    expect(writes.at(-1)).toEqual([`${DPE}:_alert_hdl.._active`, true]);
  });

  it('says the config is incomplete and inactive when re-activating it fails too', async () => {
    const { call } = setup({
      failOn: (attribute, value) =>
        rangesFailed(attribute) ??
        (attribute.endsWith(':_alert_hdl.._active') && value === true ? new Error('no write access') : undefined)
    });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('re-activating the alert also failed (no write access)');
    expect(result.message).toContain('has an incomplete, inactive alert configuration');
  });

  it('reports an incomplete, inactive config on an element that had no alert', async () => {
    const { writes, call } = setup({ alertType: DpConfigType.DPCONFIG_NONE, failOn: rangesFailed });
    const result = await call('alarm-set', { config: { dpe: DPE, direction: 'ASC', thresholds: [80] } });

    expect(result.error).toBe(true);
    expect(result.message).toContain('has an incomplete, inactive alert configuration');
    expect(result.message).toContain('alarm-delete');
    expect(attrs(writes)).not.toContain('_alert_hdl.._active');
  });

  it('says the configuration was written in full when only the activation fails, and a second attempt works', async () => {
    let activations = 0;
    const { writes, call } = setup({
      failOn: (attribute, value) =>
        attribute.endsWith(':_alert_hdl.._active') && value === true && activations++ === 0
          ? new Error('activation failed')
          : undefined
    });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('activation failed');
    expect(result.message).toContain('The new alert configuration was written in full');
    expect(result.message).toContain('a second attempt worked and the alert is active');
    expect(result.message).not.toContain('ranges failed');
    expect(writes.at(-1)).toEqual([`${DPE}:_alert_hdl.._active`, true]);
  });

  it('says the new configuration is inactive when activating it fails twice', async () => {
    const { call } = setup({
      failOn: (attribute, value) =>
        attribute.endsWith(':_alert_hdl.._active') && value === true ? new Error('activation failed') : undefined
    });
    const result = await call('alarm-set', { config: forceConfig });

    expect(result.error).toBe(true);
    expect(result.message).toContain('also on a second attempt (activation failed)');
    expect(result.message).toContain(`${DPE} has the new configuration but is inactive, activate it`);
    expect(result.message).not.toContain('ranges failed');
  });

  it('reports the activation failure on an element that had no alert', async () => {
    const { call } = setup({
      alertType: DpConfigType.DPCONFIG_NONE,
      failOn: (attribute, value) =>
        attribute.endsWith(':_alert_hdl.._active') && value === true ? new Error('activation failed') : undefined
    });
    const result = await call('alarm-set', { config: { dpe: DPE, direction: 'ASC', thresholds: [80] } });

    expect(result.error).toBe(true);
    expect(result.message).toContain(`${DPE} has the new configuration but is inactive`);
    expect(result.message).not.toContain('incomplete');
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

  it('stops when states are still pending after one acknowledgement, and leaves the alert active', async () => {
    const { writes, call } = setup({ ackPossibleAfterAck: true });
    const result = await call('alarm-delete', { dpe: DPE });

    expect(result.error).toBe(true);
    expect(result.message).toContain('still has unacknowledged states after one acknowledgement');
    expect(result.message).toContain('not deleted and is still active');
    expect(attrs(writes)).toEqual(['_alert_hdl.._ack']);
  });

  it('turns the alert back on when deleting the config fails', async () => {
    const { writes, call } = setup({
      failOn: attribute =>
        attribute.endsWith(':_alert_hdl.._type') ? new Error('31, Config type change failed') : undefined
    });
    const result = await call('alarm-delete', { dpe: DPE });

    expect(result.error).toBe(true);
    expect(result.message).toContain('Config type change failed');
    expect(result.message).toContain(`not deleted; alert handling for ${DPE} was turned back on`);
    expect(writes.at(-1)).toEqual([`${DPE}:_alert_hdl.._active`, true]);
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
