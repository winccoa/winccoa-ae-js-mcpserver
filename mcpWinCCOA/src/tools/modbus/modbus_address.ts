/**
 * Modbus Address Configuration Tool
 *
 * MCP tool for configuring Modbus/TCP peripheral addresses on datapoint elements.
 */

import { z } from 'zod';
import { ModbusConnection } from '../../helpers/drivers/ModbusConnection.js';
import { createSuccessResponse, createErrorResponse } from '../../utils/helpers.js';
import type { ServerContext } from '../../types/index.js';
import {
  MODBUS_TRANSFORMATIONS,
  MODBUS_MODES,
  MODBUS_FUNCTION_CODES,
  type ModbusTransformationName,
  type ModbusMode
} from '../../types/drivers/modbus.js';

const TRANSFORMATION_NAMES = Object.keys(MODBUS_TRANSFORMATIONS) as [ModbusTransformationName, ...ModbusTransformationName[]];
const MODE_NAMES = Object.keys(MODBUS_MODES) as [ModbusMode, ...ModbusMode[]];

/**
 * Register Modbus address tools
 * @param server - MCP server instance
 * @param context - Server context with winccoa, configs, etc.
 * @returns Number of tools registered
 */
export function registerTools(server: any, context: ServerContext): number {
  const modbus = new ModbusConnection(context.winccoa);

  server.tool(
    "modbus-add-address-config",
    `Configures a Modbus/TCP peripheral address for a datapoint element (WCCOAmod driver).

    Sets _distrib (driver number) and _address in one call. The device is an existing
    Modbus connection datapoint of type _Mod_Plc (e.g. "_Mod_Plc_1"); its PlcNumber is used in
    the address reference "M.<PlcNumber>.<FunctionCode>.<Address>".

    Required parameters:
    - dpeName: Full datapoint element name (e.g. "Pump1.Current")
    - connectionName: _Mod_Plc datapoint of the device (e.g. "_Mod_Plc_1")
    - functionCode: Modbus function code. Allowed per mode:
      - InputPoll, InputSingleQuery: 1 (coils), 2 (discrete inputs), 3 (holding registers),
        4 (input registers), 7 (exception status), 24 (FIFO queue)
      - Output, InputSpont: 5 (single coil), 6 (single register), 15 (multiple coils),
        16 (multiple registers), 23 (read/write registers)
      - OutputSingle: 6, 16 (boolean transformation only)
      - IOPoll, IOSingleQuery: 1, 3
      - IOSpont: 23
    - address: Register or coil address (reference number, 0-65535)
    - transformation: How the raw data is converted: int16, int32, int64, uint16, uint32, uint64,
      byte, float (32-bit), floatWithTimestamp, double (64-bit), boolean, booleanAsByte, string, blob,
      mod10Size2, mod10Size3, mod10Size4

    Optional parameters:
    - mode: InputPoll (default), InputSingleQuery, InputSpont, Output, OutputSingle, IOPoll,
      IOSingleQuery, IOSpont
    - pollGroup: Poll group for InputPoll/IOPoll (default "_Modbus_Poll_1s"; created as _PollGroup if missing).
      Without a system prefix the local system is used and the name is written as "<System>:_Name";
      a poll group of another system ("System2:_Poll1s") must already exist.
    - pollInterval: Interval in ms if the poll group is created (default 1000)
    - subindex: Bit or element offset within the block that is read (default 0). For boolean on
      registers (FC 3/4/16/24) this is the bit number. The maximum depends on transformation and
      function code (240-byte frame), e.g. FC 3/4/16/24: boolean 1919, byte 239, int16/uint16 119,
      int32/uint32/float 59, int64/uint64/double 29, string/blob 0; FC 1/2/15: boolean 1919;
      FC 5: booleanAsByte 0; FC 6: boolean 15, byte 3, int16/uint16 0; FC 7: boolean 7, byte 0.
      Combinations not listed are rejected as incompatible.
    - bitCount: Boolean with FC 3/4/16/24 only: number of consecutive bits (1-16) read as one value
    - length: string/blob only: number of bytes (1-240), appended to the reference as ":<length>"
    - oldNewComparison: Low-level old/new comparison for inputs (default true)
    - active: Activate the address (default true)
    - driverNumber: -num of the WCCOAmod manager. Default: read from <connection>.DrvNumber,
      which the driver sets once it has used the connection.

    Example: 32-bit float from holding registers 10/11 of PLC _Mod_Plc_1, polled every second:
    {
      "dpeName": "Pump1.Current",
      "connectionName": "_Mod_Plc_1",
      "functionCode": 3,
      "address": 10,
      "transformation": "float",
      "pollGroup": "_Poll1s"
    }

    Byte and word order of multi-register values is set per connection (_Mod_Plc ConfigFlags) or in
    the [mod] config section, not per address.

    Returns: The reference, direction, transformation type and driver number that were written.`,
    {
      dpeName: z.string().min(1).describe('Full datapoint element name (e.g. "Pump1.Current")'),
      connectionName: z.string().min(1).describe('Modbus connection datapoint of type _Mod_Plc (e.g. "_Mod_Plc_1")'),
      functionCode: z
        .number()
        .int()
        .refine(fc => MODBUS_FUNCTION_CODES.includes(fc), {
          message: `functionCode must be one of ${MODBUS_FUNCTION_CODES.join(', ')}`
        })
        .describe(`Modbus function code (${MODBUS_FUNCTION_CODES.join(', ')})`),
      address: z.number().int().min(0).max(65535).describe('Register or coil address (0-65535)'),
      transformation: z.enum(TRANSFORMATION_NAMES).describe('Transformation type (e.g. "float", "int16", "boolean")'),
      mode: z.enum(MODE_NAMES).optional().describe('Address mode (default "InputPoll")'),
      pollGroup: z.string().min(1).optional().describe('Poll group for InputPoll/IOPoll (default "_Modbus_Poll_1s")'),
      pollInterval: z.number().int().positive().optional().describe('Interval in ms if the poll group is created (default 1000)'),
      subindex: z.number().int().min(0).max(1919).optional().describe('Bit or element offset (default 0; maximum depends on transformation and function code)'),
      bitCount: z.number().int().min(1).max(16).optional().describe('Boolean with FC 3/4/16/24: number of bits (1-16)'),
      length: z.number().int().min(1).max(240).optional().describe('string/blob: number of bytes (1-240)'),
      oldNewComparison: z.boolean().optional().describe('Low-level old/new comparison for inputs (default true)'),
      active: z.boolean().optional().describe('Activate the address (default true)'),
      driverNumber: z
        .number()
        .int()
        .min(1)
        .max(99)
        .optional()
        .describe('WCCOAmod manager number (default: read from the connection)')
    },
    async (params: any) => {
      try {
        const result = await modbus.configureAddress(params);
        return createSuccessResponse({
          dpeName: params.dpeName,
          connectionName: params.connectionName,
          mode: params.mode ?? 'InputPoll',
          ...result,
          message: 'Modbus address configured successfully'
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error('Error configuring Modbus address:', error);
        return createErrorResponse(`Failed to configure Modbus address: ${errorMessage}`, {
          dpeName: params.dpeName
        });
      }
    }
  );

  return 1;
}
