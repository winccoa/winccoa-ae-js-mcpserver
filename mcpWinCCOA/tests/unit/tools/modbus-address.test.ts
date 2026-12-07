/**
 * Unit tests for Modbus address configuration
 *
 * Tests:
 *  - Reference string and parameter validation (pure functions)
 *  - ModbusConnection.configureAddress: attributes written, driver number and
 *    poll group handling, connection checks
 *  - modbus-add-address-config: schema and response structure
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { z } from 'zod';
import { WinccoaManager } from 'winccoa-manager';
import {
  ModbusConnection,
  buildModbusReference,
  validateModbusAddressParams
} from '../../../src/helpers/drivers/ModbusConnection.js';
import { registerTools } from '../../../src/tools/modbus/modbus_address.js';
import type { ModbusAddressParams } from '../../../src/types/drivers/modbus.js';

const base: ModbusAddressParams = {
  dpeName: 'Pump1.Current',
  connectionName: '_Mod_Plc_1',
  functionCode: 3,
  address: 10,
  transformation: 'float'
};

// ---------------------------------------------------------------------------
// Pure functions
// ---------------------------------------------------------------------------

describe('buildModbusReference', () => {
  it('builds M.<plc>.<fc>.<address>', () => {
    expect(buildModbusReference(1, 3, 10)).toBe('M.1.3.10');
  });

  it('appends the byte count for string/blob', () => {
    expect(buildModbusReference(2, 3, 100, 20)).toBe('M.2.3.100:20');
  });
});

describe('validateModbusAddressParams', () => {
  it('accepts a polled holding register', () => {
    expect(() => validateModbusAddressParams(base)).not.toThrow();
  });

  it('rejects a function code that does not fit the mode', () => {
    expect(() => validateModbusAddressParams({ ...base, functionCode: 16 })).toThrow(/not available in mode InputPoll/);
    expect(() => validateModbusAddressParams({ ...base, mode: 'Output', functionCode: 3 })).toThrow(/Allowed function codes: 5, 6, 15, 16, 23/);
    expect(() => validateModbusAddressParams({ ...base, mode: 'IOPoll', functionCode: 4 })).toThrow(/Allowed function codes: 1, 3/);
  });

  it('accepts write function codes for outputs', () => {
    expect(() => validateModbusAddressParams({ ...base, mode: 'Output', functionCode: 16 })).not.toThrow();
    expect(() => validateModbusAddressParams({ ...base, mode: 'OutputSingle', functionCode: 6, transformation: 'boolean' })).not.toThrow();
  });

  it('requires an address divisible by 16 for FC 15 in InputSpont mode', () => {
    expect(() => validateModbusAddressParams({ ...base, mode: 'InputSpont', functionCode: 15, address: 17, transformation: 'boolean' })).toThrow(/divisible by 16/);
    expect(() => validateModbusAddressParams({ ...base, mode: 'InputSpont', functionCode: 15, address: 32, transformation: 'boolean' })).not.toThrow();
  });

  it('allows bitCount only for boolean on registers and within one register', () => {
    expect(() => validateModbusAddressParams({ ...base, transformation: 'boolean', bitCount: 3, subindex: 4 })).not.toThrow();
    expect(() => validateModbusAddressParams({ ...base, bitCount: 3 })).toThrow(/only valid for the boolean/);
    expect(() => validateModbusAddressParams({ ...base, functionCode: 1, transformation: 'boolean', bitCount: 3 })).toThrow(/only valid for the boolean/);
    expect(() => validateModbusAddressParams({ ...base, transformation: 'boolean', bitCount: 4, subindex: 14 })).toThrow(/register boundary/);
  });

  it('allows length only for string and blob', () => {
    expect(() => validateModbusAddressParams({ ...base, transformation: 'string', length: 20 })).not.toThrow();
    expect(() => validateModbusAddressParams({ ...base, length: 20 })).toThrow(/string and blob/);
  });

  it('rejects out-of-range addresses and subindexes', () => {
    expect(() => validateModbusAddressParams({ ...base, address: 65536 })).toThrow(/0 and 65535/);
    expect(() => validateModbusAddressParams({ ...base, subindex: 2000 })).toThrow(/subindex/);
  });

  it('rejects unknown transformations and modes', () => {
    expect(() => validateModbusAddressParams({ ...base, transformation: 'real' as any })).toThrow(/Unknown transformation/);
    expect(() => validateModbusAddressParams({ ...base, mode: 'Poll' as any })).toThrow(/Unknown mode/);
  });
});

// ---------------------------------------------------------------------------
// ModbusConnection.configureAddress
// ---------------------------------------------------------------------------

describe('ModbusConnection.configureAddress', () => {
  let winccoa: any;
  let modbus: ModbusConnection;
  let existing: Set<string>;

  /** Attribute -> value of the _distrib/_address dpSetWait call */
  function addressWrite(): Record<string, any> {
    const call = winccoa.dpSetWait.mock.calls.find(
      ([dpes]: [string[]]) => Array.isArray(dpes) && dpes.some(d => d.includes(':_address.'))
    );
    expect(call).toBeDefined();
    const map: Record<string, any> = {};
    call[0].forEach((d: string, i: number) => {
      map[d.replace(/^.*:/, '')] = call[1][i];
    });
    return map;
  }

  beforeEach(() => {
    winccoa = new WinccoaManager();
    existing = new Set(['Pump1.Current', '_Mod_Plc_1', '_Poll1s']);
    winccoa.dpExists.mockImplementation((n: string) => existing.has(n));
    winccoa.dpTypeName.mockImplementation((n: string) =>
      n.startsWith('_Mod_Plc') ? '_Mod_Plc' : n.startsWith('_Poll') || n.startsWith('_Modbus_Poll') ? '_PollGroup' : 'Pump'
    );
    winccoa.dpGet.mockImplementation(async (dpe: string) => {
      if (dpe === '_Mod_Plc_1.PlcNumber') return 1;
      if (dpe === '_Mod_Plc_1.DrvNumber') return 2;
      return null;
    });
    winccoa.dpNames.mockReturnValue(['System1:_Mod_Plc_1', 'System1:_Mod_Plc_2']);
    modbus = new ModbusConnection(winccoa);
  });

  it('uses the shared manager it is given', () => {
    expect((modbus as any).winccoa).toBe(winccoa);
  });

  it('writes _distrib and _address for a polled float', async () => {
    const result = await modbus.configureAddress({ ...base, pollGroup: '_Poll1s' });

    const w = addressWrite();
    expect(w['_distrib.._type']).toBe(56);
    expect(w['_distrib.._driver']).toBe(2);
    expect(w['_address.._type']).toBe(16);
    expect(w['_address.._drv_ident']).toBe('MODBUS');
    expect(w['_address.._reference']).toBe('M.1.3.10');
    expect(w['_address.._direction']).toBe(4);
    expect(w['_address.._datatype']).toBe(566);
    expect(w['_address.._subindex']).toBe(0);
    expect(w['_address.._lowlevel']).toBe(true);
    expect(w['_address.._offset']).toBe(0);
    expect(w['_address.._poll_group']).toBe('_Poll1s');
    expect(w['_address.._active']).toBe(true);
    expect(w['_address.._connection']).toBeUndefined();

    expect(result).toMatchObject({ reference: 'M.1.3.10', driverNumber: 2, pollGroup: '_Poll1s' });
    expect(winccoa.dpCreate).not.toHaveBeenCalled();
  });

  it('accepts the connection name without the leading underscore', async () => {
    const result = await modbus.configureAddress({ ...base, connectionName: 'Mod_Plc_1', pollGroup: '_Poll1s' });
    expect(result.reference).toBe('M.1.3.10');
  });

  it('creates the default poll group when it does not exist', async () => {
    await modbus.configureAddress({ ...base, pollInterval: 500 });
    expect(winccoa.dpCreate).toHaveBeenCalledWith('_Modbus_Poll_1s', '_PollGroup');
    expect(winccoa.dpSetWait).toHaveBeenCalledWith(
      ['_Modbus_Poll_1s.PollInterval', '_Modbus_Poll_1s.Active'],
      [500, true]
    );
    expect(addressWrite()['_address.._poll_group']).toBe('_Modbus_Poll_1s');
  });

  it('writes an output without poll group and without low-level comparison', async () => {
    await modbus.configureAddress({ ...base, mode: 'Output', functionCode: 16, transformation: 'int16' });
    const w = addressWrite();
    expect(w['_address.._direction']).toBe(1);
    expect(w['_address.._datatype']).toBe(561);
    expect(w['_address.._lowlevel']).toBe(false);
    expect(w['_address.._poll_group']).toBeUndefined();
  });

  it('writes the bit count of a boolean bit group to _offset', async () => {
    await modbus.configureAddress({ ...base, transformation: 'boolean', subindex: 4, bitCount: 3, pollGroup: '_Poll1s' });
    const w = addressWrite();
    expect(w['_address.._datatype']).toBe(567);
    expect(w['_address.._subindex']).toBe(4);
    expect(w['_address.._offset']).toBe(3);
  });

  it('prefers an explicit driver number', async () => {
    const result = await modbus.configureAddress({ ...base, driverNumber: 7, pollGroup: '_Poll1s' });
    expect(result.driverNumber).toBe(7);
    expect(addressWrite()['_distrib.._driver']).toBe(7);
  });

  it('asks for driverNumber when the connection has none yet', async () => {
    winccoa.dpGet.mockImplementation(async (dpe: string) => (dpe.endsWith('.PlcNumber') ? 1 : 0));
    await expect(modbus.configureAddress({ ...base, pollGroup: '_Poll1s' })).rejects.toThrow(/Pass driverNumber/);
  });

  it('lists the available connections when the connection is unknown', async () => {
    await expect(modbus.configureAddress({ ...base, connectionName: '_Mod_Plc_9' }))
      .rejects.toThrow(/Available connections: _Mod_Plc_1, _Mod_Plc_2/);
    expect(winccoa.dpSetWait).not.toHaveBeenCalled();
  });

  it('rejects a connection datapoint of another type', async () => {
    existing.add('Pump1');
    await expect(modbus.configureAddress({ ...base, connectionName: 'Pump1' })).rejects.toThrow(/not of type _Mod_Plc/);
  });

  it('rejects a missing datapoint element', async () => {
    await expect(modbus.configureAddress({ ...base, dpeName: 'Nope.Value' })).rejects.toThrow(/does not exist/);
  });

  it('rejects a poll group of the wrong type', async () => {
    existing.add('_Mod_Plc_2');
    await expect(modbus.configureAddress({ ...base, pollGroup: '_Mod_Plc_2' })).rejects.toThrow(/not _PollGroup/);
  });
});

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

type CapturedTool = {
  schema: z.ZodObject<z.ZodRawShape>;
  handler: (...args: any[]) => any;
};

describe('modbus-add-address-config tool', () => {
  const capturedTools = new Map<string, CapturedTool>();
  const winccoa: any = new WinccoaManager();

  beforeAll(() => {
    const mockServer = {
      tool(name: string, _d: string, schema: z.ZodRawShape, handler: (...args: any[]) => any) {
        capturedTools.set(name, { schema: z.object(schema), handler });
      }
    };
    expect(registerTools(mockServer as any, { winccoa } as any)).toBe(1);
  });

  it('accepts a minimal input and rejects unknown values', () => {
    const schema = capturedTools.get('modbus-add-address-config')!.schema;
    expect(schema.safeParse(base).success).toBe(true);
    expect(schema.safeParse({ ...base, functionCode: 8 }).success).toBe(false);
    expect(schema.safeParse({ ...base, transformation: 'real' }).success).toBe(false);
    expect(schema.safeParse({ ...base, mode: 'Poll' }).success).toBe(false);
    expect(schema.safeParse({ ...base, address: -1 }).success).toBe(false);
  });

  it('returns the written configuration', async () => {
    winccoa.dpExists.mockReturnValue(true);
    winccoa.dpTypeName.mockImplementation((n: string) => (n === '_Mod_Plc_1' ? '_Mod_Plc' : '_PollGroup'));
    winccoa.dpGet.mockImplementation(async (dpe: string) => (dpe.endsWith('.PlcNumber') ? 1 : 2));

    const response = await capturedTools.get('modbus-add-address-config')!.handler({ ...base, pollGroup: '_Poll1s' });
    const body = JSON.parse(response.content[0].text);
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      dpeName: 'Pump1.Current',
      reference: 'M.1.3.10',
      transformation: 566,
      direction: 4,
      driverNumber: 2,
      mode: 'InputPoll'
    });
  });

  it('returns an error response on failure', async () => {
    winccoa.dpExists.mockReturnValue(false);
    const response = await capturedTools.get('modbus-add-address-config')!.handler(base);
    const body = JSON.parse(response.content[0].text);
    expect(body.error).toBe(true);
    expect(body.message).toMatch(/does not exist/);
  });
});
