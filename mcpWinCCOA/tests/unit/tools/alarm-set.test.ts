/**
 * Unit tests for src/tools/alarms/alarm_set.ts
 *
 * Tests:
 *  - Alarm class selection (defaults, three-entry lists, one class per threshold)
 *  - Range attributes of analog alerts: limits, classes, texts, hysteresis
 *  - Handler: validation before writing, binary texts, response content
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { z } from 'zod';
import {
  registerTools,
  selectAlarmClasses,
  buildAnalogAlertRanges,
  AlarmDirection
} from '../../../src/tools/alarms/alarm_set.js';
import { DpeType } from '../../../src/types/winccoa/constants.js';

/** Turn parallel attribute/value lists into a lookup object */
function toMap(ranges: { attributes: string[]; values: any[] }): Record<string, any> {
  const map: Record<string, any> = {};
  ranges.attributes.forEach((a, i) => {
    map[a] = ranges.values[i];
  });
  return map;
}

// ---------------------------------------------------------------------------
// selectAlarmClasses
// ---------------------------------------------------------------------------

describe('selectAlarmClasses', () => {
  it('uses the most severe default classes (ASC)', () => {
    expect(selectAlarmClasses(1, AlarmDirection.ASC)).toEqual(['alert.']);
    expect(selectAlarmClasses(2, AlarmDirection.ASC)).toEqual(['warning.', 'alert.']);
    expect(selectAlarmClasses(3, AlarmDirection.ASC)).toEqual(['information.', 'warning.', 'alert.']);
  });

  it('uses the most severe default classes (DESC)', () => {
    expect(selectAlarmClasses(1, AlarmDirection.DESC)).toEqual(['alert.']);
    expect(selectAlarmClasses(2, AlarmDirection.DESC)).toEqual(['alert.', 'warning.']);
    expect(selectAlarmClasses(3, AlarmDirection.DESC)).toEqual(['alert.', 'warning.', 'information.']);
  });

  it('applies one class per threshold in the order given', () => {
    expect(selectAlarmClasses(2, AlarmDirection.ASC, ['warning.', 'alert.'])).toEqual(['warning.', 'alert.']);
    expect(selectAlarmClasses(2, AlarmDirection.DESC, ['alert.', 'warning.'])).toEqual(['alert.', 'warning.']);
  });

  it('keeps the three-entry behaviour for fewer thresholds', () => {
    expect(selectAlarmClasses(2, AlarmDirection.ASC, ['a.', 'b.', 'c.'])).toEqual(['b.', 'c.']);
    expect(selectAlarmClasses(2, AlarmDirection.DESC, ['a.', 'b.', 'c.'])).toEqual(['a.', 'b.']);
  });

  it('falls back to the defaults for an empty list', () => {
    expect(selectAlarmClasses(1, AlarmDirection.ASC, [])).toEqual(['alert.']);
  });
});

// ---------------------------------------------------------------------------
// buildAnalogAlertRanges
// ---------------------------------------------------------------------------

describe('buildAnalogAlertRanges', () => {
  it('builds n+1 MINMAX ranges with sorted limits (ASC)', () => {
    const m = toMap(buildAnalogAlertRanges([115, 105], DpeType.DPEL_FLOAT, AlarmDirection.ASC));
    expect(m['_alert_hdl.1._type']).toBe(4);
    expect(m['_alert_hdl.1._l_limit']).toBe(-3.4e38);
    expect(m['_alert_hdl.1._u_limit']).toBe(105);
    expect(m['_alert_hdl.2._l_limit']).toBe(105);
    expect(m['_alert_hdl.2._u_limit']).toBe(115);
    expect(m['_alert_hdl.3._l_limit']).toBe(115);
    expect(m['_alert_hdl.3._u_limit']).toBe(3.4e38);
    expect(m['_alert_hdl.1._class']).toBeUndefined();
    expect(m['_alert_hdl.2._class']).toBe('warning.');
    expect(m['_alert_hdl.3._class']).toBe('alert.');
    expect(m['_alert_hdl.4._type']).toBeUndefined();
  });

  it('puts a value equal to a threshold into the upper range (ASC) and lower range (DESC)', () => {
    const asc = toMap(buildAnalogAlertRanges([10], DpeType.DPEL_FLOAT, AlarmDirection.ASC));
    expect(asc['_alert_hdl.1._u_incl']).toBe(false);
    expect(asc['_alert_hdl.2._l_incl']).toBe(true);

    const desc = toMap(buildAnalogAlertRanges([10], DpeType.DPEL_FLOAT, AlarmDirection.DESC));
    expect(desc['_alert_hdl.1._u_incl']).toBe(true);
    expect(desc['_alert_hdl.2._l_incl']).toBe(false);
    expect(desc['_alert_hdl.1._class']).toBe('alert.');
    expect(desc['_alert_hdl.2._class']).toBeUndefined();
  });

  it('uses the limits of the element type', () => {
    const m = toMap(buildAnalogAlertRanges([100], DpeType.DPEL_INT, AlarmDirection.ASC));
    expect(m['_alert_hdl.1._l_limit']).toBe(-32768);
    expect(m['_alert_hdl.2._u_limit']).toBe(32767);
  });

  it('writes one text per range, lowest range first', () => {
    const m = toMap(buildAnalogAlertRanges([105, 115], DpeType.DPEL_FLOAT, AlarmDirection.ASC, {
      texts: ['OK', 'High', 'Very high']
    }));
    expect(m['_alert_hdl.1._text']).toBe('OK');
    expect(m['_alert_hdl.2._text']).toBe('High');
    expect(m['_alert_hdl.3._text']).toBe('Very high');
  });

  it('writes no text attributes without texts', () => {
    const r = buildAnalogAlertRanges([105, 115], DpeType.DPEL_FLOAT, AlarmDirection.ASC);
    expect(r.attributes.some(a => a.endsWith('._text'))).toBe(false);
    expect(r.attributes.some(a => a.includes('_hyst_'))).toBe(false);
  });

  it('rejects a texts list that does not match the number of ranges', () => {
    expect(() => buildAnalogAlertRanges([105, 115], DpeType.DPEL_FLOAT, AlarmDirection.ASC, {
      texts: ['High', 'Very high']
    })).toThrow(/one entry per range \(3 for 2 thresholds\)/);
  });

  it('writes value hysteresis as absolute barriers per range', () => {
    const m = toMap(buildAnalogAlertRanges([105, 115], DpeType.DPEL_FLOAT, AlarmDirection.ASC, {
      hysteresis: 2
    }));
    for (const i of [1, 2, 3]) {
      expect(m[`_alert_hdl.${i}._hyst_type`]).toBe(1);
    }
    // range 2 is entered from below above 107 and left downwards below 103
    expect(m['_alert_hdl.1._l_hyst_limit']).toBe(-3.4e38);
    expect(m['_alert_hdl.1._u_hyst_limit']).toBe(103);
    expect(m['_alert_hdl.2._l_hyst_limit']).toBe(107);
    expect(m['_alert_hdl.2._u_hyst_limit']).toBe(113);
    expect(m['_alert_hdl.3._l_hyst_limit']).toBe(117);
    expect(m['_alert_hdl.3._u_hyst_limit']).toBe(3.4e38);
  });

  it('keeps per-threshold hysteresis with its threshold when sorting', () => {
    const m = toMap(buildAnalogAlertRanges([115, 105], DpeType.DPEL_FLOAT, AlarmDirection.ASC, {
      hysteresis: [3, 1]
    }));
    // threshold 105 has hysteresis 1, threshold 115 has hysteresis 3
    expect(m['_alert_hdl.1._u_hyst_limit']).toBe(104);
    expect(m['_alert_hdl.2._l_hyst_limit']).toBe(106);
    expect(m['_alert_hdl.2._u_hyst_limit']).toBe(112);
    expect(m['_alert_hdl.3._l_hyst_limit']).toBe(118);
  });

  it('clamps hysteresis barriers to the limits of the element type', () => {
    const m = toMap(buildAnalogAlertRanges([32760], DpeType.DPEL_INT, AlarmDirection.ASC, { hysteresis: 20 }));
    expect(m['_alert_hdl.2._l_hyst_limit']).toBe(32767);
  });

  it('rejects overlapping hysteresis bands', () => {
    expect(() => buildAnalogAlertRanges([105, 115], DpeType.DPEL_FLOAT, AlarmDirection.ASC, {
      hysteresis: 5
    })).toThrow(/overlap/);
  });

  it('rejects a hysteresis list of the wrong length', () => {
    expect(() => buildAnalogAlertRanges([105, 115], DpeType.DPEL_FLOAT, AlarmDirection.ASC, {
      hysteresis: [1]
    })).toThrow(/one value per threshold/);
  });

  it('writes hysteresis barriers of DESC thresholds', () => {
    const m = toMap(buildAnalogAlertRanges([20, 10], DpeType.DPEL_FLOAT, AlarmDirection.DESC, {
      hysteresis: [2, 1]
    }));
    // threshold 10 (hysteresis 1) separates ranges 1 and 2, threshold 20 (hysteresis 2) ranges 2 and 3
    expect(m['_alert_hdl.1._class']).toBe('alert.');
    expect(m['_alert_hdl.2._class']).toBe('warning.');
    expect(m['_alert_hdl.3._class']).toBeUndefined();
    // falling: the value enters range 2 below 18 and range 1 below 9
    expect(m['_alert_hdl.3._l_hyst_limit']).toBe(22);
    expect(m['_alert_hdl.2._u_hyst_limit']).toBe(18);
    expect(m['_alert_hdl.2._l_hyst_limit']).toBe(11);
    expect(m['_alert_hdl.1._u_hyst_limit']).toBe(9);
    expect(m['_alert_hdl.1._l_hyst_limit']).toBe(-3.4e38);
    expect(m['_alert_hdl.3._u_hyst_limit']).toBe(3.4e38);
  });

  it('rejects fractional hysteresis on integer elements', () => {
    for (const type of [DpeType.DPEL_CHAR, DpeType.DPEL_INT, DpeType.DPEL_UINT, DpeType.DPEL_LONG, DpeType.DPEL_ULONG]) {
      expect(() => buildAnalogAlertRanges([100], type, AlarmDirection.ASC, { hysteresis: 0.5 }))
        .toThrow(/whole number on an integer element/);
      expect(() => buildAnalogAlertRanges([100, 120], type, AlarmDirection.DESC, { hysteresis: [2, 1.5] }))
        .toThrow(/whole number/);
    }
  });

  it('accepts whole-number hysteresis on integer elements', () => {
    const m = toMap(buildAnalogAlertRanges([100, 120], DpeType.DPEL_INT, AlarmDirection.DESC, { hysteresis: 3 }));
    expect(m['_alert_hdl.1._u_hyst_limit']).toBe(97);
    expect(m['_alert_hdl.2._l_hyst_limit']).toBe(103);
    expect(m['_alert_hdl.2._u_hyst_limit']).toBe(117);
    expect(m['_alert_hdl.3._l_hyst_limit']).toBe(123);
    for (const v of Object.values(m)) {
      if (typeof v === 'number') expect(Number.isInteger(v)).toBe(true);
    }
  });

  it('accepts fractional hysteresis on float elements', () => {
    const m = toMap(buildAnalogAlertRanges([10], DpeType.DPEL_FLOAT, AlarmDirection.ASC, { hysteresis: 0.5 }));
    expect(m['_alert_hdl.2._l_hyst_limit']).toBe(10.5);
  });

  it('rejects duplicate thresholds and more than three thresholds', () => {
    expect(() => buildAnalogAlertRanges([5, 5], DpeType.DPEL_FLOAT, AlarmDirection.ASC)).toThrow(/distinct/);
    expect(() => buildAnalogAlertRanges([1, 2, 3, 4], DpeType.DPEL_FLOAT, AlarmDirection.ASC)).toThrow(/Maximum 3/);
  });
});

// ---------------------------------------------------------------------------
// Tool registration and handler
// ---------------------------------------------------------------------------

type CapturedTool = {
  schema: z.ZodObject<z.ZodRawShape>;
  handler: (...args: any[]) => any;
};

const capturedTools = new Map<string, CapturedTool>();

const mockServer = {
  tool(name: string, _description: string, schema: z.ZodRawShape, handler: (...args: any[]) => any) {
    capturedTools.set(name, { schema: z.object(schema), handler });
  }
};

const winccoa = {
  dpExists: vi.fn(),
  dpElementType: vi.fn(),
  dpGet: vi.fn(),
  dpSetWait: vi.fn()
};

beforeAll(() => {
  registerTools(mockServer as any, { winccoa } as any);
});

beforeEach(() => {
  winccoa.dpExists.mockReset().mockReturnValue(true);
  winccoa.dpElementType.mockReset().mockReturnValue(DpeType.DPEL_FLOAT);
  winccoa.dpGet.mockReset().mockResolvedValue(0);
  winccoa.dpSetWait.mockReset().mockResolvedValue(undefined);
});

/** All attribute/value pairs written through dpSetWait */
function written(): Record<string, any> {
  const map: Record<string, any> = {};
  for (const [dpes, values] of winccoa.dpSetWait.mock.calls) {
    if (Array.isArray(dpes)) {
      dpes.forEach((d: string, i: number) => {
        map[d] = values[i];
      });
    } else {
      map[dpes] = values;
    }
  }
  return map;
}

describe('alarm-set schema', () => {
  let schema: z.ZodObject<z.ZodRawShape>;

  beforeAll(() => {
    schema = capturedTools.get('alarm-set')!.schema;
  });

  it('accepts texts and hysteresis', () => {
    expect(schema.safeParse({
      config: {
        dpe: 'Motor.Current',
        direction: 'ASC',
        thresholds: [105, 115],
        texts: ['OK', 'High', 'Very high'],
        hysteresis: [1, 2]
      }
    }).success).toBe(true);
    expect(schema.safeParse({
      config: { dpe: 'Motor.Current', direction: 'ASC', thresholds: [105], hysteresis: 2 }
    }).success).toBe(true);
  });

  it('limits the number and length of texts', () => {
    const base = { dpe: 'Motor.Current', direction: 'ASC', thresholds: [1, 2, 3] };
    expect(schema.safeParse({ config: { ...base, texts: ['a', 'b', 'c', 'd'] } }).success).toBe(true);
    expect(schema.safeParse({ config: { ...base, texts: ['a', 'b', 'c', 'd', 'e'] } }).success).toBe(false);
    expect(schema.safeParse({ config: { ...base, texts: ['x'.repeat(255), 'b', 'c', 'd'] } }).success).toBe(true);
    expect(schema.safeParse({ config: { ...base, texts: ['x'.repeat(256), 'b', 'c', 'd'] } }).success).toBe(false);
  });

  it('limits the number and length of alarm classes', () => {
    const base = { dpe: 'Motor.Current', direction: 'ASC', thresholds: [1] };
    expect(schema.safeParse({ config: { ...base, alarmClasses: ['a.', 'b.', 'c.', 'd.'] } }).success).toBe(false);
    expect(schema.safeParse({ config: { ...base, alarmClasses: ['x'.repeat(256)] } }).success).toBe(false);
  });

  it('rejects an empty alarm class name', () => {
    const bool = { dpe: 'Pump.Running', direction: 'ASC' };
    expect(schema.safeParse({ config: { ...bool, alarmClasses: [''] } }).success).toBe(false);
    expect(schema.safeParse({ config: { ...bool, alarmClasses: [] } }).success).toBe(true);
    expect(schema.safeParse({ config: { dpe: 'Motor.Current', direction: 'ASC', thresholds: [1, 2], alarmClasses: ['warning.', ''] } }).success).toBe(false);
  });

  it('rejects negative hysteresis', () => {
    expect(schema.safeParse({
      config: { dpe: 'Motor.Current', direction: 'ASC', thresholds: [105], hysteresis: -1 }
    }).success).toBe(false);
  });
});

describe('alarm-set handler', () => {
  const call = async (config: any) =>
    JSON.parse((await capturedTools.get('alarm-set')!.handler({ config })).content[0].text);

  it('writes texts, classes and hysteresis of an analog alert', async () => {
    const result = await call({
      dpe: 'Motor.Current',
      direction: 'ASC',
      thresholds: [105, 115],
      alarmClasses: ['warning.', 'alert.'],
      texts: ['OK', 'Motor current high', 'Motor overcurrent'],
      hysteresis: 2
    });
    expect(result.success).toBe(true);

    const w = written();
    expect(w['Motor.Current:_alert_hdl.._type']).toBe(13);
    expect(w['Motor.Current:_alert_hdl.2._class']).toBe('warning.');
    expect(w['Motor.Current:_alert_hdl.3._class']).toBe('alert.');
    expect(w['Motor.Current:_alert_hdl.2._text']).toBe('Motor current high');
    expect(w['Motor.Current:_alert_hdl.2._l_hyst_limit']).toBe(107);
    expect(w['Motor.Current:_alert_hdl.._active']).toBe(true);

    expect(result.data.alarmClasses).toEqual(['warning.', 'alert.']);
    expect(result.data.hysteresis).toBe(2);
  });

  it('writes _text0 and _text1 of a binary alert', async () => {
    winccoa.dpElementType.mockReturnValue(DpeType.DPEL_BOOL);
    const result = await call({ dpe: 'Motor.Trip', direction: 'ASC', texts: ['OK', 'Motor trip'] });
    expect(result.success).toBe(true);

    const w = written();
    expect(w['Motor.Trip:_alert_hdl.._type']).toBe(12);
    expect(w['Motor.Trip:_alert_hdl.._text0']).toBe('OK');
    expect(w['Motor.Trip:_alert_hdl.._text1']).toBe('Motor trip');
    expect(w['Motor.Trip:_alert_hdl.._ok_range']).toBe(false);
  });

  it('rejects hysteresis on a binary alert without writing', async () => {
    winccoa.dpElementType.mockReturnValue(DpeType.DPEL_BOOL);
    const result = await call({ dpe: 'Motor.Trip', direction: 'ASC', hysteresis: 1 });
    expect(result.error).toBe(true);
    expect(winccoa.dpSetWait).not.toHaveBeenCalled();
  });

  it('leaves an existing alert untouched when the new configuration is invalid', async () => {
    winccoa.dpGet.mockResolvedValue(13); // an analog alert exists
    const result = await call({
      dpe: 'Motor.Current',
      direction: 'ASC',
      thresholds: [105, 115],
      texts: ['only one'],
      force: true
    });
    expect(result.error).toBe(true);
    expect(result.message).toMatch(/one entry per range/);
    expect(winccoa.dpSetWait).not.toHaveBeenCalled();
  });

  it('uses the default class for an empty alarmClasses list on a binary alert', async () => {
    winccoa.dpElementType.mockReturnValue(DpeType.DPEL_BOOL);
    const result = await call({ dpe: 'Motor.Trip', direction: 'ASC', alarmClasses: [] });
    expect(result.success).toBe(true);
    expect(written()['Motor.Trip:_alert_hdl.._class']).toBe('alert.');
    expect(result.data.alarmClasses).toEqual(['alert.']);
  });

  it('rejects fractional hysteresis on an integer element without writing', async () => {
    winccoa.dpElementType.mockReturnValue(DpeType.DPEL_INT);
    const result = await call({ dpe: 'Tank.Level', direction: 'DESC', thresholds: [10, 20], hysteresis: 0.5 });
    expect(result.error).toBe(true);
    expect(result.message).toMatch(/whole number/);
    expect(winccoa.dpSetWait).not.toHaveBeenCalled();
  });

  it('applies the input limits to a config passed as a JSON string', async () => {
    const result = await call(JSON.stringify({
      dpe: 'Motor.Current', direction: 'ASC', thresholds: [105], texts: ['OK', 'x'.repeat(256)]
    }));
    expect(result.error).toBe(true);
    expect(result.message).toMatch(/Invalid config: texts\.1/);
    expect(winccoa.dpSetWait).not.toHaveBeenCalled();
  });

  it('returns the classes actually applied, not the input list', async () => {
    const result = await call({
      dpe: 'Tank.Level', direction: 'DESC', thresholds: [10, 20], alarmClasses: ['a.', 'b.', 'c.']
    });
    expect(result.success).toBe(true);
    expect(result.data.alarmClasses).toEqual(['a.', 'b.']);
  });

  it('refuses to overwrite an existing alert without force', async () => {
    winccoa.dpGet.mockResolvedValue(13);
    const result = await call({ dpe: 'Motor.Current', direction: 'ASC', thresholds: [105] });
    expect(result.error).toBe(true);
    expect(result.message).toMatch(/force: true/);
  });
});
