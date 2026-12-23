/**
 * Modbus Driver Types
 *
 * Type definitions for Modbus/TCP peripheral addresses (WCCOAmod).
 * A Modbus address references a PLC configured on an internal datapoint of
 * type _Mod_Plc; the reference string is "M.<PlcNumber>.<FunctionCode>.<Address>".
 */

import { DpAddressDirection } from '../winccoa/constants.js';

// ============================================================================
// Modbus Enums
// ============================================================================

/**
 * Modbus transformation types (_address.._datatype)
 */
export enum ModbusTransformation {
  Undefined = 560,
  Int16 = 561,
  Int32 = 562,
  UInt16 = 563,
  UInt32 = 564,
  Byte = 565,
  Float = 566,
  Boolean = 567,
  BooleanAsByte = 568,
  String = 569,
  Blob = 570,
  Int64 = 571,
  Double = 572,
  FloatWithTimestamp = 573,
  UInt64 = 574,
  Mod10Size2 = 575,
  Mod10Size3 = 576,
  Mod10Size4 = 577
}

/**
 * Transformation names accepted by the tool, mapped to the transformation type
 */
export const MODBUS_TRANSFORMATIONS = {
  int16: ModbusTransformation.Int16,
  int32: ModbusTransformation.Int32,
  int64: ModbusTransformation.Int64,
  uint16: ModbusTransformation.UInt16,
  uint32: ModbusTransformation.UInt32,
  uint64: ModbusTransformation.UInt64,
  byte: ModbusTransformation.Byte,
  float: ModbusTransformation.Float,
  floatWithTimestamp: ModbusTransformation.FloatWithTimestamp,
  double: ModbusTransformation.Double,
  boolean: ModbusTransformation.Boolean,
  booleanAsByte: ModbusTransformation.BooleanAsByte,
  string: ModbusTransformation.String,
  blob: ModbusTransformation.Blob,
  mod10Size2: ModbusTransformation.Mod10Size2,
  mod10Size3: ModbusTransformation.Mod10Size3,
  mod10Size4: ModbusTransformation.Mod10Size4
} as const;

export type ModbusTransformationName = keyof typeof MODBUS_TRANSFORMATIONS;

/**
 * Modbus function codes
 */
export enum ModbusFunctionCode {
  ReadCoils = 1,
  ReadDiscreteInputs = 2,
  ReadHoldingRegisters = 3,
  ReadInputRegisters = 4,
  WriteSingleCoil = 5,
  WriteSingleRegister = 6,
  ReadExceptionStatus = 7,
  WriteMultipleCoils = 15,
  WriteMultipleRegisters = 16,
  ReadWriteMultipleRegisters = 23,
  ReadFifoQueue = 24
}

/**
 * Address modes accepted by the tool, mapped to _address.._direction
 */
export const MODBUS_MODES = {
  /** Cyclic read via a poll group */
  InputPoll: DpAddressDirection.DPATTR_ADDR_MODE_INPUT_POLL,
  /** Read on request (single query) */
  InputSingleQuery: DpAddressDirection.DPATTR_ADDR_MODE_INPUT_SQUERY,
  /** Unsolicited input: the device writes to the driver */
  InputSpont: DpAddressDirection.DPATTR_ADDR_MODE_INPUT_SPONT,
  /** Write to the device (output group) */
  Output: DpAddressDirection.DPATTR_ADDR_MODE_OUTPUT,
  /** Write to the device, only the changed bit of a register (output single) */
  OutputSingle: DpAddressDirection.DPATTR_ADDR_MODE_OUTPUT_SINGLE,
  /** Read cyclically via a poll group and write on change */
  IOPoll: DpAddressDirection.DPATTR_ADDR_MODE_IO_POLL,
  /** Read on request and write on change */
  IOSingleQuery: DpAddressDirection.DPATTR_ADDR_MODE_IO_SQUERY,
  /** Unsolicited input and output (FC 23) */
  IOSpont: DpAddressDirection.DPATTR_ADDR_MODE_IO_SPONT
} as const;

export type ModbusMode = keyof typeof MODBUS_MODES;

/**
 * Function codes allowed per address mode (as offered by the WinCC OA
 * Modbus address panel)
 */
export const MODBUS_FUNCTION_CODES_BY_MODE: Record<ModbusMode, readonly number[]> = {
  InputPoll: [1, 2, 3, 4, 7, 24],
  InputSingleQuery: [1, 2, 3, 4, 7, 24],
  InputSpont: [5, 6, 15, 16, 23],
  Output: [5, 6, 15, 16, 23],
  OutputSingle: [6, 16],
  IOPoll: [1, 3],
  IOSingleQuery: [1, 3],
  IOSpont: [23]
};

/** Modes that need a poll group */
export const MODBUS_POLL_MODES: readonly ModbusMode[] = ['InputPoll', 'IOPoll'];

/** Modes that read from the device (low-level comparison applies) */
export const MODBUS_INPUT_MODES: readonly ModbusMode[] = [
  'InputPoll',
  'InputSingleQuery',
  'InputSpont',
  'IOPoll',
  'IOSingleQuery',
  'IOSpont'
];

/** All function codes the tool accepts */
export const MODBUS_FUNCTION_CODES: readonly number[] = Object.values(ModbusFunctionCode).filter(
  (v): v is number => typeof v === 'number'
);

/**
 * Register-based function codes that allow a bit group for the boolean transformation
 * (FC 3, 4, 16 and 24 are the register FCs listed for boolean in the subindex table, see below)
 */
export const MODBUS_BIT_GROUP_FUNCTION_CODES: readonly number[] = [3, 4, 16, 24];

/** Transformations allowed in mode OutputSingle (only the changed bit of a register is written) */
export const MODBUS_OUTPUT_SINGLE_TRANSFORMATIONS: readonly ModbusTransformationName[] = ['boolean'];

/** Register limits shared by FC 3, 4, 16, 24 (and FC 23, see MODBUS_MAX_SUBINDEX) */
const REGISTER_FC_MAX_SUBINDEX: Partial<Record<ModbusTransformationName, number>> = {
  boolean: 1919,
  // The documentation's subindex table lists 59 for "char" (byte). The address panel allows
  // 0..239: paModSetTrafoSubIdx() in scripts/libs/modDrvPara.ctl (WinCC OA 3.21), which also
  // matches 240 bytes per frame. The panel is what writes _address configs, so its limit is used.
  byte: 239,
  int16: 119,
  uint16: 119,
  int32: 59,
  uint32: 59,
  float: 59,
  int64: 29,
  uint64: 29,
  double: 29,
  // No subindex (array) support
  string: 0,
  blob: 0,
  // Not in the documented tables: only subindex 0 is accepted
  floatWithTimestamp: 0
};

/**
 * Maximum subindex per function code and transformation. A transformation that is
 * missing for a function code is not compatible with it.
 *
 * Source: WinCC OA documentation, "Modbus/TCP Driver - Periphery Address Panel", section
 * Subindex (limits follow from the 240-byte Modbus frame and the function code):
 * https://www.winccoa.com/documentation/WinCCOA/latest/en_US/Treiber_Modbus/modbus_d_address.html
 * and "Modbus/TCP Driver - Details", section Transformations (FC compatibility):
 * https://www.winccoa.com/documentation/WinCCOA/latest/en_US/Treiber_Modbus/modbus_d_details.html
 *
 * "byte" is transformation 565 (CHAR), the "char" row of the subindex table.
 * FC 23 is not in either table; it reads/writes registers, so the register limits apply.
 */
export const MODBUS_MAX_SUBINDEX: Readonly<Record<number, Partial<Record<ModbusTransformationName, number>>>> = {
  1: { boolean: 1919 },
  2: { boolean: 1919 },
  3: { ...REGISTER_FC_MAX_SUBINDEX, mod10Size2: 0, mod10Size3: 0, mod10Size4: 0 },
  4: { ...REGISTER_FC_MAX_SUBINDEX, mod10Size2: 0, mod10Size3: 0, mod10Size4: 0 },
  5: { booleanAsByte: 0 },
  6: { boolean: 15, byte: 3, int16: 0, uint16: 0 },
  7: { boolean: 7, byte: 0 },
  15: { boolean: 1919 },
  16: { ...REGISTER_FC_MAX_SUBINDEX, mod10Size2: 0, mod10Size3: 0, mod10Size4: 0 },
  23: { ...REGISTER_FC_MAX_SUBINDEX },
  24: { ...REGISTER_FC_MAX_SUBINDEX }
};

// ============================================================================
// Modbus Interfaces
// ============================================================================

/**
 * Parameters of a Modbus peripheral address
 */
export interface ModbusAddressParams {
  /** Datapoint element, e.g. 'Pump1.Current' */
  dpeName: string;
  /** _Mod_Plc datapoint of the device, e.g. '_Mod_Plc_1' */
  connectionName: string;
  /** Modbus function code */
  functionCode: number;
  /** Reference number: register or coil address (0-65535) */
  address: number;
  /** Transformation name */
  transformation: ModbusTransformationName;
  /** Address mode (default InputPoll) */
  mode?: ModbusMode;
  /** Poll group for InputPoll/IOPoll (default '_Modbus_Poll_1s', created if missing) */
  pollGroup?: string;
  /** Interval in ms for a poll group that is created (default 1000) */
  pollInterval?: number;
  /** Subindex: bit or element offset within the read block (default 0) */
  subindex?: number;
  /** Number of consecutive bits for the boolean transformation with FC 3/4/16 */
  bitCount?: number;
  /** Number of bytes to read/write for string and blob */
  length?: number;
  /** Low-level old/new comparison for inputs (default true) */
  oldNewComparison?: boolean;
  /** Activate the address (default true) */
  active?: boolean;
  /** Driver number (-num of WCCOAmod); read from the connection if omitted */
  driverNumber?: number;
}

/**
 * Defaults for Modbus addresses
 */
export const MODBUS_DEFAULTS = {
  mode: 'InputPoll' as ModbusMode,
  pollGroup: '_Modbus_Poll_1s',
  pollInterval: 1000,
  subindex: 0,
  oldNewComparison: true,
  active: true
};
