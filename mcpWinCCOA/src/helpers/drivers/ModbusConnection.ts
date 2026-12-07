/**
 * Modbus Connection Class
 *
 * Configures Modbus/TCP peripheral addresses (WCCOAmod) on datapoint elements.
 * The device is an internal datapoint of type _Mod_Plc (e.g. _Mod_Plc_1); the
 * address reference is "M.<PlcNumber>.<FunctionCode>.<Address>[:<bytes>]".
 */

import type { WinccoaManager } from 'winccoa-manager';
import { BaseConnection } from './BaseConnection.js';
import { DpConfigType } from '../../types/winccoa/constants.js';
import type { DpAddressConfig, DpDistribConfig } from '../../types/index.js';
import {
  MODBUS_TRANSFORMATIONS,
  MODBUS_MODES,
  MODBUS_FUNCTION_CODES_BY_MODE,
  MODBUS_POLL_MODES,
  MODBUS_INPUT_MODES,
  MODBUS_BIT_GROUP_FUNCTION_CODES,
  MODBUS_DEFAULTS,
  type ModbusAddressParams,
  type ModbusMode
} from '../../types/drivers/modbus.js';

/** Datapoint type of a Modbus device connection */
const MOD_PLC_TYPE = '_Mod_Plc';

/** Highest subindex the driver accepts (boolean over a full 240-byte frame) */
const MAX_SUBINDEX = 1919;

/**
 * Result of a successful Modbus address configuration
 */
export interface ModbusAddressResult {
  reference: string;
  direction: number;
  transformation: number;
  driverNumber: number;
  pollGroup?: string;
  subindex: number;
  oldNewComparison: boolean;
  active: boolean;
}

/**
 * Build the Modbus address reference string
 *
 * @param plcNumber - PlcNumber of the _Mod_Plc datapoint
 * @param functionCode - Modbus function code
 * @param address - Register or coil address
 * @param length - Optional number of bytes (string/blob)
 * @returns Reference, e.g. 'M.1.3.10' or 'M.1.3.10:20'
 */
export function buildModbusReference(
  plcNumber: number,
  functionCode: number,
  address: number,
  length?: number
): string {
  const reference = `M.${plcNumber}.${functionCode}.${address}`;
  return length !== undefined ? `${reference}:${length}` : reference;
}

/**
 * Validate the parameters that do not need WinCC OA. Throws on the first problem.
 */
export function validateModbusAddressParams(params: ModbusAddressParams): void {
  const mode: ModbusMode = params.mode ?? MODBUS_DEFAULTS.mode;

  if (!(mode in MODBUS_MODES)) {
    throw new Error(`Unknown mode '${mode}'. Valid modes: ${Object.keys(MODBUS_MODES).join(', ')}`);
  }

  if (!(params.transformation in MODBUS_TRANSFORMATIONS)) {
    throw new Error(
      `Unknown transformation '${params.transformation}'. ` +
      `Valid transformations: ${Object.keys(MODBUS_TRANSFORMATIONS).join(', ')}`
    );
  }

  const allowed = MODBUS_FUNCTION_CODES_BY_MODE[mode];
  if (!allowed.includes(params.functionCode)) {
    throw new Error(
      `Function code ${params.functionCode} is not available in mode ${mode}. ` +
      `Allowed function codes: ${allowed.join(', ')}`
    );
  }

  if (!Number.isInteger(params.address) || params.address < 0 || params.address > 65535) {
    throw new Error(`address must be an integer between 0 and 65535, got ${params.address}`);
  }

  if (mode === 'InputSpont' && params.functionCode === 15 && params.address % 16 !== 0) {
    throw new Error(
      `With FC 15 in mode InputSpont the address must be divisible by 16, got ${params.address}`
    );
  }

  const subindex = params.subindex ?? MODBUS_DEFAULTS.subindex;
  if (!Number.isInteger(subindex) || subindex < 0 || subindex > MAX_SUBINDEX) {
    throw new Error(`subindex must be an integer between 0 and ${MAX_SUBINDEX}, got ${subindex}`);
  }

  if (params.bitCount !== undefined) {
    if (
      params.transformation !== 'boolean' ||
      !MODBUS_BIT_GROUP_FUNCTION_CODES.includes(params.functionCode)
    ) {
      throw new Error(
        `bitCount is only valid for the boolean transformation with function code ` +
        `${MODBUS_BIT_GROUP_FUNCTION_CODES.join(', ')}`
      );
    }
    if (!Number.isInteger(params.bitCount) || params.bitCount < 1 || params.bitCount > 16) {
      throw new Error(`bitCount must be an integer between 1 and 16, got ${params.bitCount}`);
    }
    if ((subindex % 16) + params.bitCount > 16) {
      throw new Error('The bit group must not cross a register boundary (subindex % 16 + bitCount <= 16)');
    }
  }

  if (params.length !== undefined) {
    if (params.transformation !== 'string' && params.transformation !== 'blob') {
      throw new Error('length is only valid for the string and blob transformations');
    }
    if (!Number.isInteger(params.length) || params.length < 1 || params.length > 240) {
      throw new Error(`length must be an integer between 1 and 240 bytes, got ${params.length}`);
    }
  }

  if (params.pollInterval !== undefined && (!Number.isInteger(params.pollInterval) || params.pollInterval < 1)) {
    throw new Error(`pollInterval must be a positive integer (ms), got ${params.pollInterval}`);
  }
}

/**
 * Modbus/TCP driver connection helper
 */
export class ModbusConnection extends BaseConnection {
  /**
   * @param winccoa - Shared WinCC OA manager (from the server context)
   */
  constructor(winccoa?: WinccoaManager) {
    super(winccoa);
  }

  /**
   * Configure a Modbus peripheral address (_distrib + _address) on a DPE
   *
   * @returns true on success
   * @throws Error with a description of the problem
   */
  async addAddressConfig(params: ModbusAddressParams): Promise<boolean> {
    await this.configureAddress(params);
    return true;
  }

  /**
   * Configure a Modbus peripheral address (_distrib + _address) on a DPE
   *
   * @returns The values written
   * @throws Error with a description of the problem
   */
  async configureAddress(params: ModbusAddressParams): Promise<ModbusAddressResult> {
    validateModbusAddressParams(params);

    const mode: ModbusMode = params.mode ?? MODBUS_DEFAULTS.mode;
    const direction = MODBUS_MODES[mode];
    const transformation: number = MODBUS_TRANSFORMATIONS[params.transformation];
    const subindex = params.subindex ?? MODBUS_DEFAULTS.subindex;
    const isInput = MODBUS_INPUT_MODES.includes(mode);
    const oldNewComparison = isInput ? (params.oldNewComparison ?? MODBUS_DEFAULTS.oldNewComparison) : false;
    const active = params.active ?? MODBUS_DEFAULTS.active;

    // 1. Datapoint element
    if (!this.checkDpExists(params.dpeName)) {
      throw new Error(`Datapoint element ${params.dpeName} does not exist. Please create it first.`);
    }

    // 2. Connection (_Mod_Plc datapoint)
    const connectionName = params.connectionName.startsWith('_')
      ? params.connectionName
      : `_${params.connectionName}`;

    if (!this.checkDpExists(connectionName) || this.winccoa.dpTypeName(connectionName) !== MOD_PLC_TYPE) {
      const available = this.winccoa.dpNames('*', MOD_PLC_TYPE).map(n => n.replace(/^[^:]*:/, ''));
      throw new Error(
        `Modbus connection ${connectionName} does not exist or is not of type ${MOD_PLC_TYPE}. ` +
        `Available connections: ${available.length > 0 ? available.join(', ') : 'none'}`
      );
    }

    const plcNumber = Number(await this.winccoa.dpGet(`${connectionName}.PlcNumber`));
    if (!Number.isInteger(plcNumber) || plcNumber < 0) {
      throw new Error(`Could not read ${connectionName}.PlcNumber`);
    }

    // 3. Driver number: explicit, or the number the driver wrote to the connection
    let driverNumber = params.driverNumber;
    if (driverNumber === undefined) {
      const fromConnection = Number(await this.winccoa.dpGet(`${connectionName}.DrvNumber`));
      if (!Number.isInteger(fromConnection) || fromConnection < 1) {
        throw new Error(
          `${connectionName}.DrvNumber is not set (the Modbus driver has not used this connection yet). ` +
          'Pass driverNumber (the -num of the WCCOAmod manager).'
        );
      }
      driverNumber = fromConnection;
    }
    if (!this.validateManagerNumber(driverNumber)) {
      throw new Error(`driverNumber must be between 1 and 99, got ${driverNumber}`);
    }

    // 4. Poll group for polled modes
    let pollGroup: string | undefined;
    if (MODBUS_POLL_MODES.includes(mode)) {
      pollGroup = await this.ensurePollGroup(
        params.pollGroup ?? MODBUS_DEFAULTS.pollGroup,
        params.pollInterval ?? MODBUS_DEFAULTS.pollInterval
      );
    }

    const reference = buildModbusReference(plcNumber, params.functionCode, params.address, params.length);

    const addressConfig: DpAddressConfig = {
      _type: DpConfigType.DPCONFIG_PERIPH_ADDR_MAIN,
      _drv_ident: 'MODBUS',
      _reference: reference,
      _direction: direction,
      _datatype: transformation,
      _subindex: subindex,
      _internal: false,
      _lowlevel: oldNewComparison,
      // Number of bits of a boolean bit group; 0 otherwise
      _offset: params.bitCount ?? 0,
      _active: active
    };
    if (pollGroup !== undefined) {
      addressConfig._poll_group = pollGroup;
    }

    const distribConfig: DpDistribConfig = {
      _type: DpConfigType.DPCONFIG_DISTRIBUTION_INFO,
      _driver: driverNumber
    };

    const ok = await this.setAddressAndDistribConfig(params.dpeName, addressConfig, distribConfig);
    if (!ok) {
      throw new Error(`Failed to set _distrib and _address on ${params.dpeName} (see the manager log)`);
    }

    return {
      reference,
      direction,
      transformation,
      driverNumber,
      ...(pollGroup !== undefined ? { pollGroup } : {}),
      subindex,
      oldNewComparison,
      active
    };
  }

  /**
   * Make sure a poll group exists; create it (active, with the given interval) if not
   *
   * @returns Poll group datapoint name (with leading underscore)
   */
  private async ensurePollGroup(name: string, intervalMs: number): Promise<string> {
    const pollGroup = name.startsWith('_') ? name : `_${name}`;

    if (this.checkDpExists(pollGroup)) {
      const type = this.winccoa.dpTypeName(pollGroup);
      if (type !== '_PollGroup') {
        throw new Error(`${pollGroup} exists but is of type ${type}, not _PollGroup`);
      }
      return pollGroup;
    }

    const created = await this.winccoa.dpCreate(pollGroup, '_PollGroup');
    if (!created) {
      throw new Error(`Failed to create poll group ${pollGroup}`);
    }
    await this.winccoa.dpSetWait([`${pollGroup}.PollInterval`, `${pollGroup}.Active`], [intervalMs, true]);
    console.log(`Created poll group ${pollGroup} (${intervalMs} ms)`);
    return pollGroup;
  }
}

