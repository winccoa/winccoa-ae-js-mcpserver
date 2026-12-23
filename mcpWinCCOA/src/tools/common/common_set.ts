/**
 * Common Config Set Tool
 *
 * MCP tool for setting common config attributes on datapoint elements.
 */

import { z } from 'zod';
import { createSuccessResponse, createErrorResponse } from '../../utils/helpers.js';
import type { ServerContext } from '../../types/index.js';

/**
 * Common config set request
 */
interface CommonConfigSetRequest {
  /** Datapoint element (e.g., 'System1:MyTag.') */
  dpe: string;
  /** Multi-language description (UTF-8) or simple string */
  description?: any;
  /** Alias name */
  alias?: string;
  /** Multi-language format (UTF-8) or simple string */
  format?: any;
  /** Multi-language unit (UTF-8) or simple string */
  unit?: any;
}

/** Result for one item of a common-set call */
interface CommonConfigSetItemResult {
  /** Position of the item in the input array (0-based) */
  index: number;
  dpe: string;
  success: boolean;
  setAttributes?: string[];
  error?: string;
}

/**
 * Set common config attributes for a datapoint element
 * All parameters are optional and independent
 */
async function setCommonConfig(
  winccoa: any,
  dpe: string,
  description?: any,
  alias?: string,
  format?: any,
  unit?: any
): Promise<string[]> {
  const setAttributes: string[] = [];

  try {
    // Set description if provided
    if (description !== undefined) {
      console.log(`Setting description for ${dpe}`);
      await winccoa.dpSetDescription(dpe, description);
      setAttributes.push('description');
    }

    // Set alias if provided
    if (alias !== undefined) {
      console.log(`Setting alias for ${dpe}`);
      await winccoa.dpSetAlias(dpe, alias);
      setAttributes.push('alias');
    }

    // Set format if provided
    if (format !== undefined) {
      console.log(`Setting format for ${dpe}`);
      await winccoa.dpSetFormat(dpe, format);
      setAttributes.push('format');
    }

    // Set unit if provided
    if (unit !== undefined) {
      console.log(`Setting unit for ${dpe}`);
      await winccoa.dpSetUnit(dpe, unit);
      setAttributes.push('unit');
    }

    return setAttributes;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to set attributes (successfully set: ${setAttributes.join(', ')}): ${errorMessage}`);
  }
}

/**
 * Validate one item and set its attributes.
 * Throws on a missing DPE, an item without attributes, or a failed set.
 */
async function applyItem(winccoa: any, item: CommonConfigSetRequest): Promise<string[]> {
  if (!item || typeof item !== 'object' || typeof item.dpe !== 'string' || item.dpe === '') {
    throw new Error('Each item needs a dpe (datapoint element name)');
  }

  // Check if DPE exists
  if (!winccoa.dpExists(item.dpe)) {
    throw new Error(`DPE ${item.dpe} does not exist in the system`);
  }

  // Validate at least one attribute is provided
  if (
    item.description === undefined &&
    item.alias === undefined &&
    item.format === undefined &&
    item.unit === undefined
  ) {
    throw new Error('At least one attribute must be provided (description, alias, format, or unit)');
  }

  return setCommonConfig(winccoa, item.dpe, item.description, item.alias, item.format, item.unit);
}

/**
 * Register common config set tools
 * @param server - MCP server instance
 * @param context - Server context with winccoa, configs, etc.
 * @returns Number of tools registered
 */
export function registerTools(server: any, context: ServerContext): number {
  const { winccoa } = context;

  const itemSchema = z.object({
    dpe: z.string().describe('Datapoint element name (e.g., System1:MyTag.)'),
    description: z.any().optional().describe('Multi-language description (UTF-8) or string'),
    alias: z.string().optional().describe('Alias name'),
    format: z.any().optional().describe('Multi-language format (UTF-8) or string'),
    unit: z.any().optional().describe('Multi-language unit (UTF-8) or string')
  });

  server.tool(
    "common-set",
    `Set one or more common config attributes for one datapoint element, or for many in one call.

    All parameters are optional and independent. You can set any combination from 0 to 4 attributes.
    Attributes not specified will remain unchanged.
    Does NOT require existing _common config - WinCC OA creates it automatically.

    Language Strings (description, format, unit):
    - Simple string: "Temperature" (auto-converted to UTF-8 default language)
    - Multi-language UTF-8: { "en_US.utf8": "Temperature", "de_AT.utf8": "Temperatur" }
    - IMPORTANT: Language strings MUST use UTF-8 encoding (.utf8), NOT ISO encoding

    Batch: pass an array of items as config to set many elements in one call (at least one
    item; an empty array is rejected). Items are applied in order; each one reports its own
    result, and a failing item does not stop the others. No rollback: items already set stay
    set when a later item fails. An item that does not match the schema (for example a missing
    dpe, or an alias that is not a string) rejects the whole batch before anything is set.
    Pass the batch as a JSON array, not as a string.

    Input limit: the whole call must stay within MCP_MAX_TOOL_INPUT_ELEMENTS (default 1000).
    It counts array entries and object keys, including the keys of language objects:
    elements = 1 + per item (1 + its keys + the keys of its language objects).
    - { dpe, description: "...", unit: "..." } counts 4: about 249 items per call by default.
    - { dpe, description: {2 languages}, unit: {2 languages} } counts 8: about 124 items.
    A call over the limit is rejected before anything is set.

    Examples:

    Set only unit:
    {
      "dpe": "System1:Temperature.",
      "unit": "°C"
    }

    Set description and unit:
    {
      "dpe": "System1:Temperature.",
      "description": "Sensor temperature",
      "unit": "°C"
    }

    Set all four attributes:
    {
      "dpe": "System1:Temperature.",
      "description": { "en_US.utf8": "Temperature", "de_AT.utf8": "Temperatur" },
      "alias": "TempSensor1",
      "format": "%6.2f",
      "unit": { "en_US.utf8": "°C", "de_AT.utf8": "°C" }
    }

    Set only alias:
    {
      "dpe": "System1:Pump.",
      "alias": "MainPump"
    }

    Batch:
    [
      { "dpe": "System1:Pump1.speed", "description": "Pump 1 speed", "unit": "rpm" },
      { "dpe": "System1:Pump2.speed", "description": "Pump 2 speed", "unit": "rpm" }
    ]

    Returns: for one item, the list of attributes that were set. For a batch, data with total,
    succeeded, failed and one result per item (index, dpe, success, setAttributes or error).
    A batch in which every item failed is returned as an error, with the same data.
    `,
    {
      config: z.union([
        itemSchema,
        z.array(itemSchema).min(1),
        z.string()
      ])
    },
    async ({ config }: { config: CommonConfigSetRequest | CommonConfigSetRequest[] | string }) => {
      let parsedConfig: CommonConfigSetRequest | CommonConfigSetRequest[];
      try {
        // Parse string if needed
        parsedConfig = typeof config === 'string' ? JSON.parse(config) : config;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        return createErrorResponse(`Failed to set common config: invalid JSON: ${errorMessage}`);
      }

      if (Array.isArray(parsedConfig)) {
        // A string is one input element, so a batch inside it would bypass
        // MCP_MAX_TOOL_INPUT_ELEMENTS: only accept batches as real arrays.
        if (typeof config === 'string') {
          return createErrorResponse(
            'Failed to set common config: pass a batch as a JSON array, not as a string'
          );
        }
        return setBatch(winccoa, parsedConfig);
      }

      try {
        console.log('========================================');
        console.log('Setting Common Config');
        console.log('========================================');
        console.log(`DPE: ${parsedConfig.dpe}`);

        const setAttributes = await applyItem(winccoa, parsedConfig);

        console.log(`✓ Set attributes: ${setAttributes.join(', ')}`);
        console.log('========================================');
        console.log('✓ Common Config Set Complete');
        console.log('========================================');

        return createSuccessResponse({
          dpe: parsedConfig.dpe,
          message: 'Common config attributes set successfully',
          setAttributes: setAttributes
        });

      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error('========================================');
        console.error('✗ Common Config Set Failed');
        console.error('========================================');
        console.error(`Error: ${errorMessage}`);

        return createErrorResponse(`Failed to set common config: ${errorMessage}`);
      }
    }
  );

  return 1; // Number of tools registered
}

/**
 * Apply a batch item by item. One failing item does not stop the others.
 */
async function setBatch(winccoa: any, items: CommonConfigSetRequest[]) {
  const results: CommonConfigSetItemResult[] = [];

  for (const [index, item] of items.entries()) {
    const dpe = item && typeof item === 'object' && typeof item.dpe === 'string' ? item.dpe : '';
    try {
      const setAttributes = await applyItem(winccoa, item);
      results.push({ index, dpe, success: true, setAttributes });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`✗ common-set ${dpe || '(no dpe)'}: ${errorMessage}`);
      results.push({ index, dpe, success: false, error: errorMessage });
    }
  }

  const succeeded = results.filter(r => r.success).length;
  const failed = results.length - succeeded;
  console.log(`common-set batch: ${succeeded} of ${results.length} items set`);
  const summary = { total: results.length, succeeded, failed, results };

  if (succeeded === 0) {
    // Same place as on success (under data), so clients read one shape.
    return createErrorResponse(`Failed to set common config: all ${results.length} items failed`, {
      data: summary
    });
  }
  return createSuccessResponse(
    summary,
    failed > 0
      ? `${failed} of ${results.length} items failed; see results`
      : `Common config attributes set for ${succeeded} items`
  );
}
