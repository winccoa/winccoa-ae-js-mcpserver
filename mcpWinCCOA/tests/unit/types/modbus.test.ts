/**
 * Snapshot tests for src/types/drivers/modbus.ts
 *
 * Pins the wire values written to _address (transformation types, directions,
 * function codes per mode). A snapshot failure means a wire-protocol value
 * changed — review carefully before updating.
 *
 * To update after intentional changes: npx vitest run --update-snapshots
 */

import { describe, it, expect } from 'vitest';
import {
  ModbusTransformation,
  MODBUS_TRANSFORMATIONS,
  MODBUS_MODES,
  MODBUS_FUNCTION_CODES_BY_MODE,
  MODBUS_DEFAULTS,
  MODBUS_FUNCTION_CODES,
  MODBUS_BIT_GROUP_FUNCTION_CODES,
  MODBUS_MAX_SUBINDEX
} from '../../../src/types/drivers/modbus.js';

describe('Modbus enum values (snapshot)', () => {
  it('ModbusTransformation values match snapshot', () => {
    expect(ModbusTransformation).toMatchSnapshot();
  });

  it('transformation names match snapshot', () => {
    expect(MODBUS_TRANSFORMATIONS).toMatchSnapshot();
  });

  it('modes map to address directions', () => {
    expect(MODBUS_MODES).toMatchSnapshot();
  });

  it('function codes per mode match snapshot', () => {
    expect(MODBUS_FUNCTION_CODES_BY_MODE).toMatchSnapshot();
  });

  it('function codes and bit-group function codes match snapshot', () => {
    expect({ all: MODBUS_FUNCTION_CODES, bitGroup: MODBUS_BIT_GROUP_FUNCTION_CODES }).toMatchSnapshot();
  });

  it('maximum subindex per function code and transformation matches snapshot', () => {
    expect(MODBUS_MAX_SUBINDEX).toMatchSnapshot();
  });

  it('defaults match snapshot', () => {
    expect(MODBUS_DEFAULTS).toMatchSnapshot();
  });
});
