/**
 * Alarm Set Tool
 *
 * MCP tool for creating and updating alarm configurations on datapoint elements.
 */

import { z } from 'zod';
import { createSuccessResponse, createErrorResponse } from '../../utils/helpers.js';
import { DpConfigType, DpeType, DpAlertRangeType } from '../../types/winccoa/constants.js';
import type { ServerContext } from '../../types/index.js';
import {
  hasAlertConfig,
  hasUnacknowledgedStates,
  separateAckAlarmClass,
  acknowledgeAlert,
  deactivateAlert,
  reactivateAlert
} from './alert_helpers.js';

/**
 * Alarm Direction
 */
export enum AlarmDirection {
  /** Ascending: Higher values trigger higher severity alarms */
  ASC = 'ASC',
  /** Descending: Lower values trigger higher severity alarms */
  DESC = 'DESC'
}

/**
 * Default alarm classes
 */
const DEFAULT_ALARM_CLASSES = {
  ASC: ['information.', 'warning.', 'alert.'],
  DESC: ['alert.', 'warning.', 'information.']
};

/**
 * Alarm configuration request
 */
interface AlarmConfigRequest {
  /** Datapoint element (e.g., 'System1:MyTag.') */
  dpe: string;
  /** Direction: ASC or DESC */
  direction: AlarmDirection;
  /** Thresholds for analog alarms (1-3 values) */
  thresholds?: number[];
  /** Custom alarm classes (optional, uses defaults if not provided) */
  alarmClasses?: string[];
  /**
   * Alarm texts. Analog: one per range, lowest range first (thresholds.length + 1).
   * Binary: [text for FALSE, text for TRUE].
   */
  texts?: string[];
  /** Hysteresis for analog alarms: one value for all thresholds, or one per threshold */
  hysteresis?: number | number[];
  /** Force update even if alert already exists */
  force?: boolean;
  /** Acknowledge pending states of the existing alert before it is changed (operator action) */
  acknowledge?: boolean;
}

/**
 * How far an alert update got, so a failure can be reported accurately
 */
interface AlertWriteProgress {
  /** The new _alert_hdl.._type was written in its own step */
  typeWritten: boolean;
  /** All range attributes were written too; only activating the alert was left */
  rangesWritten: boolean;
}

/**
 * Hysteresis type of an alert range (_alert_hdl.<range>._hyst_type)
 */
const DPATTR_HYST_VALUE = 1;

/** Input limits: at most 3 thresholds give 4 ranges, so 4 texts; binary alerts use 2. */
export const MAX_ALARM_TEXTS = 4;
/** Maximum length of one alarm text */
export const MAX_ALARM_TEXT_LENGTH = 255;
/** Maximum number of custom alarm classes (one per threshold, or three ordered like the defaults) */
export const MAX_ALARM_CLASSES = 3;
/** Maximum length of one alarm class name */
export const MAX_ALARM_CLASS_LENGTH = 255;

/** Element types that store integers: their limits and hysteresis barriers must be whole numbers */
const INTEGER_DPE_TYPES: number[] = [
  DpeType.DPEL_CHAR,
  DpeType.DPEL_INT,
  DpeType.DPEL_UINT,
  DpeType.DPEL_LONG,
  DpeType.DPEL_ULONG
];

/**
 * Options for the ranges of an analog alert
 */
export interface AnalogAlertOptions {
  /** Custom alarm classes */
  alarmClasses?: string[];
  /** One text per range, lowest range first */
  texts?: string[];
  /** One value for all thresholds, or one per threshold (in the order given) */
  hysteresis?: number | number[];
}

/**
 * Get min/max values for a datapoint element type
 */
function getMinMaxForType(dpeType: number): [number, number] {
  switch (dpeType) {
    case DpeType.DPEL_CHAR:
      return [-128, 127];
    case DpeType.DPEL_INT:
      return [-32768, 32767];
    case DpeType.DPEL_UINT:
      return [0, 65535];
    case DpeType.DPEL_LONG:
      return [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]; // -9007199254740991 to 9007199254740991
    case DpeType.DPEL_ULONG:
      return [0, Number.MAX_SAFE_INTEGER]; // 0 to 9007199254740991
    case DpeType.DPEL_FLOAT:
      return [-3.4e38, 3.4e38];
    default:
      return [-3.4e38, 3.4e38];
  }
}

/**
 * Configure a binary alert (for BOOL datapoint elements)
 */
async function configureBinaryAlert(
  winccoa: any,
  dpe: string,
  direction: AlarmDirection,
  alarmClass: string = 'alert.',
  texts?: string[]
): Promise<void> {
  console.log(`🔔 Configuring binary alert for ${dpe}, direction: ${direction}`);

  // ok_range: TRUE when DESC (alarm on FALSE), FALSE when ASC (alarm on TRUE)
  const okRange = direction === AlarmDirection.DESC;

  const dpes = [
    `${dpe}:_alert_hdl.._type`,
    `${dpe}:_alert_hdl.._class`,
    `${dpe}:_alert_hdl.._ok_range`
  ];
  const values: any[] = [
    DpConfigType.DPCONFIG_ALERT_BINARYSIGNAL,
    alarmClass,
    okRange
  ];

  if (texts !== undefined) {
    dpes.push(`${dpe}:_alert_hdl.._text0`, `${dpe}:_alert_hdl.._text1`);
    values.push(texts[0], texts[1]);
  }

  dpes.push(`${dpe}:_alert_hdl.._active`);
  values.push(true);

  await winccoa.dpSetWait(dpes, values);

  console.log(`✓ Binary alert configured for ${dpe}`);
}

/**
 * Select the alarm class of each alarm range, lowest range first.
 *
 * With exactly one class per threshold, the classes are used in the order given.
 * Otherwise the classes are picked from a three-entry list ordered like the defaults
 * (ASC: information, warning, alert; DESC: alert, warning, information): ASC uses the
 * last `count` entries, DESC the first `count` entries.
 *
 * @param count - Number of alarm ranges (= number of thresholds)
 * @param direction - Alarm direction
 * @param alarmClasses - Custom alarm classes (optional)
 * @returns One alarm class per alarm range, lowest range first
 */
export function selectAlarmClasses(
  count: number,
  direction: AlarmDirection,
  alarmClasses?: string[]
): string[] {
  if (alarmClasses && alarmClasses.length === count) {
    return [...alarmClasses];
  }

  const classes = alarmClasses && alarmClasses.length > 0
    ? alarmClasses
    : DEFAULT_ALARM_CLASSES[direction];

  const selected: string[] = [];
  for (let k = 0; k < count; k++) {
    const index = direction === AlarmDirection.ASC ? 3 - count + k : k;
    selected.push(classes[index] || classes[direction === AlarmDirection.ASC ? classes.length - 1 : 0]!);
  }
  return selected;
}

/**
 * Build the attribute list for the ranges of an analog alert.
 *
 * n thresholds give n+1 ranges. ASC: range 1 is the normal range, ranges 2..n+1 are
 * alarm ranges; a value equal to a threshold belongs to the upper range.
 * DESC: ranges 1..n are alarm ranges, range n+1 is the normal range; a value equal to a
 * threshold belongs to the lower range.
 *
 * Hysteresis h at threshold T: a rising value enters the upper range only above T + h,
 * a falling value enters the lower range only below T - h. WinCC OA expects this as
 * absolute barriers per range, _hyst_type = 1: a range is entered from below only above
 * its _l_hyst_limit (= lower limit + h) and from above only below its _u_hyst_limit
 * (= upper limit - h).
 *
 * @returns Parallel lists of config attributes (relative to the DPE) and values
 */
export function buildAnalogAlertRanges(
  thresholds: number[],
  dpeType: number,
  direction: AlarmDirection,
  options: AnalogAlertOptions = {}
): { attributes: string[]; values: any[] } {
  if (!thresholds || thresholds.length === 0) {
    throw new Error('No thresholds defined');
  }

  if (thresholds.length > 3) {
    throw new Error(`Maximum 3 thresholds allowed, got ${thresholds.length}`);
  }

  const n = thresholds.length;

  // Per-threshold hysteresis, kept with its threshold while sorting
  let hysteresis: number[] | undefined;
  if (options.hysteresis !== undefined) {
    hysteresis = Array.isArray(options.hysteresis)
      ? options.hysteresis
      : thresholds.map(() => options.hysteresis as number);
    if (hysteresis.length !== n) {
      throw new Error(`hysteresis must be one number or one value per threshold (${n}), got ${hysteresis.length}`);
    }
    if (hysteresis.some(h => !Number.isFinite(h) || h < 0)) {
      throw new Error('hysteresis values must be zero or positive');
    }
    // Barriers are threshold +/- hysteresis; on an integer element they must be whole numbers
    if (INTEGER_DPE_TYPES.includes(dpeType) && hysteresis.some(h => !Number.isInteger(h))) {
      throw new Error(
        `hysteresis must be a whole number on an integer element (type ${dpeType}), ` +
        `got ${hysteresis.join(', ')}`
      );
    }
  }

  const pairs = thresholds
    .map((t, k) => ({ t, h: hysteresis ? hysteresis[k]! : 0 }))
    .sort((a, b) => a.t - b.t);
  const sorted = pairs.map(p => p.t);

  for (let k = 1; k < n; k++) {
    if (sorted[k] === sorted[k - 1]) {
      throw new Error(`Thresholds must be distinct, got ${sorted[k]} twice`);
    }
    if (hysteresis && pairs[k - 1]!.t + pairs[k - 1]!.h >= pairs[k]!.t - pairs[k]!.h) {
      throw new Error(
        `Hysteresis bands of thresholds ${pairs[k - 1]!.t} and ${pairs[k]!.t} overlap; ` +
        'use smaller hysteresis values'
      );
    }
  }

  if (options.texts !== undefined && options.texts.length !== n + 1) {
    throw new Error(
      `texts must have one entry per range (${n + 1} for ${n} threshold${n === 1 ? '' : 's'}), ` +
      `lowest range first; got ${options.texts.length}`
    );
  }

  const classes = selectAlarmClasses(n, direction, options.alarmClasses);
  const [minValue, maxValue] = getMinMaxForType(dpeType);
  const clamp = (v: number) => Math.min(maxValue, Math.max(minValue, v));

  const attributes: string[] = [];
  const values: any[] = [];
  const add = (attribute: string, value: any) => {
    attributes.push(attribute);
    values.push(value);
  };

  for (let i = 1; i <= n + 1; i++) {
    const lower = i === 1 ? minValue : sorted[i - 2]!;
    const upper = i > n ? maxValue : sorted[i - 1]!;

    add(`_alert_hdl.${i}._type`, DpAlertRangeType.DPDETAIL_RANGETYPE_MINMAX);
    add(`_alert_hdl.${i}._l_limit`, lower);
    add(`_alert_hdl.${i}._u_limit`, upper);

    if (direction === AlarmDirection.ASC) {
      add(`_alert_hdl.${i}._l_incl`, true);
      add(`_alert_hdl.${i}._u_incl`, i > n);
      // Range 1 is the normal range
      if (i > 1) {
        add(`_alert_hdl.${i}._class`, classes[i - 2]);
      }
    } else {
      add(`_alert_hdl.${i}._l_incl`, i === 1);
      add(`_alert_hdl.${i}._u_incl`, true);
      // Range n+1 is the normal range
      if (i <= n) {
        add(`_alert_hdl.${i}._class`, classes[i - 1]);
      }
    }

    if (options.texts !== undefined) {
      add(`_alert_hdl.${i}._text`, options.texts[i - 1]);
    }

    if (hysteresis) {
      const lowerHyst = i === 1 ? minValue : clamp(lower + pairs[i - 2]!.h);
      const upperHyst = i > n ? maxValue : clamp(upper - pairs[i - 1]!.h);
      add(`_alert_hdl.${i}._hyst_type`, DPATTR_HYST_VALUE);
      add(`_alert_hdl.${i}._l_hyst_limit`, lowerHyst);
      add(`_alert_hdl.${i}._u_hyst_limit`, upperHyst);
    }
  }

  return { attributes, values };
}

/**
 * Configure an analog alert (for numeric datapoint elements)
 *
 * @param ranges - Range attributes from buildAnalogAlertRanges()
 * @param progress - Set to typeWritten once the new _type is written
 */
async function configureAnalogAlert(
  winccoa: any,
  dpe: string,
  ranges: { attributes: string[]; values: any[] },
  progress: AlertWriteProgress
): Promise<void> {
  console.log(`🔔 Configuring analog alert for ${dpe}`);

  // Create the alert configuration
  await winccoa.dpSetWait(
    [
      `${dpe}:_alert_hdl.._type`,
      `${dpe}:_alert_hdl.._orig_hdl`
    ],
    [
      DpConfigType.DPCONFIG_ALERT_NONBINARYSIGNAL,
      false
    ]
  );
  // From here on the previous configuration is gone: a later failure leaves an incomplete one
  progress.typeWritten = true;

  // Set all range parameters
  await winccoa.dpSetWait(ranges.attributes.map(a => `${dpe}:${a}`), ranges.values);
  progress.rangesWritten = true;

  // Activate the alert configuration
  await winccoa.dpSetWait(`${dpe}:_alert_hdl.._active`, true);

  console.log(`✓ Analog alert configured for ${dpe}`);
}

/**
 * Get the datapoint element type using the official dpElementType() API
 */
function getDpeType(winccoa: any, dpe: string): number {
  try {
    // Use dpElementType() instead of dpGet() - this returns the correct WinccoaElementType
    return winccoa.dpElementType(dpe);
  } catch (error) {
    throw new Error(`Cannot determine type of DPE ${dpe}: ${error}`);
  }
}

/**
 * Input schema of one alarm configuration. Also applied to a config passed as a JSON string.
 */
const alarmConfigSchema = z.object({
  dpe: z.string().describe('Datapoint element name (e.g., System1:MyTag.)'),
  direction: z.enum(['ASC', 'DESC']).describe('Alarm direction: ASC (ascending) or DESC (descending)'),
  thresholds: z.array(z.number()).max(3).optional().describe('Thresholds for analog alarms (1-3 values)'),
  alarmClasses: z.array(z.string().min(1).max(MAX_ALARM_CLASS_LENGTH)).max(MAX_ALARM_CLASSES).optional().describe(
    'Custom alarm classes (optional). One per threshold, lowest alarm range first; or three entries ordered like the defaults. ' +
    'Class names must not be empty. An empty list uses the defaults'
  ),
  texts: z.array(z.string().max(MAX_ALARM_TEXT_LENGTH)).max(MAX_ALARM_TEXTS).optional().describe(
    `Alarm texts (optional, max ${MAX_ALARM_TEXT_LENGTH} characters each). Analog: one per range including the normal range, ` +
    'lowest range first (thresholds + 1 entries). Binary: [text for FALSE, text for TRUE]'
  ),
  hysteresis: z.union([z.number().nonnegative(), z.array(z.number().nonnegative()).max(3)]).optional().describe(
    'Hysteresis for analog alarms (optional), in engineering units: one value for all thresholds or one per threshold. ' +
    'A rising value enters the upper range above threshold + hysteresis, a falling value leaves it below threshold - hysteresis. ' +
    'Must be a whole number on integer elements'
  ),
  force: z.boolean().optional().describe('Force update even if alert exists'),
  acknowledge: z.boolean().optional().describe(
    'With force: acknowledge pending (unacknowledged) states of the existing alert before changing it. ' +
    'This is an operator action; without it, an alert with unacknowledged states is not changed'
  )
});

/**
 * Register alarm set tools
 * @param server - MCP server instance
 * @param context - Server context with winccoa, configs, etc.
 * @returns Number of tools registered
 */
export function registerTools(server: any, context: ServerContext): number {
  const { winccoa } = context;

  server.tool(
    "alarm-set",
    `Set or update alarm configuration for a datapoint element in WinCC OA.

    Supports both binary alarms (for BOOL datapoints) and analog alarms (for numeric datapoints).

    Binary alarm: Triggers when the value is TRUE (ASC) or FALSE (DESC)
    Analog alarm: Triggers based on threshold values (1-3 thresholds)

    Default alarm classes:
    - ASC (ascending): ['information.', 'warning.', 'alert.']
    - DESC (descending): ['alert.', 'warning.', 'information.']

    Custom alarm classes can be provided via the alarmClasses parameter. With one class per
    threshold, the classes are applied to the alarm ranges in that order, lowest range first.

    Optional per-range settings:
    - texts: alarm text of each range (shown in the alarm list). Analog: one per range including
      the normal range, lowest range first (thresholds + 1 entries). Binary: [text for FALSE, text for TRUE].
    - hysteresis: dead band around each threshold in engineering units (one number for all thresholds,
      or one per threshold) so a value that fluctuates around a threshold does not raise and clear
      the alarm repeatedly. With threshold 80 and hysteresis 2 the alarm comes above 82 and goes below 78.
      On integer elements (CHAR, INT, UINT, LONG, ULONG) hysteresis must be a whole number.

    The response field alarmClasses lists the classes actually applied, one per alarm range,
    lowest range first (binary: the single class used), not the input list.

    Examples:

    Binary alarm (ASC):
    {
      "dpe": "System1:MyBoolTag.",
      "direction": "ASC"
    }

    Analog alarm with 1 threshold:
    {
      "dpe": "System1:Temperature.",
      "direction": "ASC",
      "thresholds": [80]
    }

    Analog alarm with 3 thresholds:
    {
      "dpe": "System1:Pressure.",
      "direction": "ASC",
      "thresholds": [50, 75, 90]
    }

    With custom alarm classes:
    {
      "dpe": "System1:Level.",
      "direction": "DESC",
      "thresholds": [20, 10],
      "alarmClasses": ["low.", "critical.", "emergency."]
    }

    With range texts, one class per threshold and hysteresis:
    {
      "dpe": "System1:Motor.Current",
      "direction": "ASC",
      "thresholds": [105, 115],
      "alarmClasses": ["warning.", "alert."],
      "texts": ["OK", "Motor current high", "Motor overcurrent"],
      "hysteresis": 2
    }

    Binary alarm with texts:
    {
      "dpe": "System1:Motor.Trip",
      "direction": "ASC",
      "texts": ["OK", "Motor trip"]
    }

    CAUTION: Alarm configurations directly affect production monitoring. Use with care.
    `,
    {
      config: z.union([alarmConfigSchema, z.string()])
    },
    async ({ config }: { config: AlarmConfigRequest | string }) => {
      // Set once an existing alert has been deactivated, so a failed update can turn it back on
      let deactivatedDpe: string | undefined;
      // The analog alert writes _type before its ranges; a failure after that leaves a half-written config
      const progress: AlertWriteProgress = { typeWritten: false, rangesWritten: false };
      let targetDpe: string | undefined;
      try {
        // Parse string if needed; a JSON string gets the same validation as an object
        let parsedConfig: AlarmConfigRequest;
        if (typeof config === 'string') {
          const result = alarmConfigSchema.safeParse(JSON.parse(config));
          if (!result.success) {
            throw new Error(
              'Invalid config: ' +
              result.error.issues.map(i => `${i.path.join('.') || 'config'}: ${i.message}`).join('; ')
            );
          }
          parsedConfig = result.data as AlarmConfigRequest;
        } else {
          parsedConfig = config;
        }

        console.log('========================================');
        console.log('Setting Alarm Configuration');
        console.log('========================================');
        console.log(`DPE: ${parsedConfig.dpe}`);

        // Check if DPE exists
        if (!winccoa.dpExists(parsedConfig.dpe)) {
          throw new Error(`DPE ${parsedConfig.dpe} does not exist in the system`);
        }

        // Get DPE type
        const dpeType = getDpeType(winccoa, parsedConfig.dpe);
        console.log(`DPE Type: ${dpeType}`);

        const isBinary = dpeType === DpeType.DPEL_BOOL;
        const isAnalog = [
          DpeType.DPEL_CHAR,
          DpeType.DPEL_INT,
          DpeType.DPEL_UINT,
          DpeType.DPEL_LONG,
          DpeType.DPEL_ULONG,
          DpeType.DPEL_FLOAT
        ].includes(dpeType);

        if (!isBinary && !isAnalog) {
          throw new Error(`Unsupported DPE type: ${dpeType}. Supported types are: BOOL (23), CHAR (19), INT (21), UINT (20), LONG (54), ULONG (58), FLOAT (22)`);
        }

        // Validate everything before an existing configuration is touched
        let analogRanges: { attributes: string[]; values: any[] } | undefined;
        if (isBinary) {
          if (parsedConfig.texts !== undefined && parsedConfig.texts.length !== 2) {
            throw new Error(
              `texts for a binary alarm must be [text for FALSE, text for TRUE], got ${parsedConfig.texts.length} entries`
            );
          }
          if (parsedConfig.hysteresis !== undefined) {
            throw new Error('hysteresis applies to analog alarms only');
          }
        } else {
          if (!parsedConfig.thresholds || parsedConfig.thresholds.length === 0) {
            throw new Error('Thresholds are required for analog alarms');
          }
          analogRanges = buildAnalogAlertRanges(parsedConfig.thresholds, dpeType, parsedConfig.direction, {
            alarmClasses: parsedConfig.alarmClasses,
            texts: parsedConfig.texts,
            hysteresis: parsedConfig.hysteresis
          });
        }

        // Check if alert configuration already exists
        const hasConfig = await hasAlertConfig(winccoa, parsedConfig.dpe);
        if (hasConfig && !parsedConfig.force) {
          return createErrorResponse(
            `Alert configuration already exists for ${parsedConfig.dpe}. Use force: true to overwrite.`
          );
        }

        // Deactivate existing configuration if exists. WinCC OA refuses the type change while the
        // alert has unacknowledged states, so they are acknowledged first, but only on request.
        if (hasConfig) {
          const separateAckClass = await separateAckAlarmClass(winccoa, parsedConfig.dpe);
          if (separateAckClass) {
            return createErrorResponse(
              `Alert for ${parsedConfig.dpe} is in alarm and its alert class (${separateAckClass}) acknowledges ` +
              'CAME and WENT separately: WinCC OA refuses to change the alert until the alarm has gone and its ' +
              'WENT is acknowledged. Nothing was acknowledged or changed; try again after the value has left ' +
              'the alarm range.'
            );
          }
          if (await hasUnacknowledgedStates(winccoa, parsedConfig.dpe)) {
            if (!parsedConfig.acknowledge) {
              return createErrorResponse(
                `Alert for ${parsedConfig.dpe} has unacknowledged states; acknowledge first or pass acknowledge: true. ` +
                'The existing alert was not changed.'
              );
            }
            console.log(`🔔 Acknowledging alert for ${parsedConfig.dpe}`);
            await acknowledgeAlert(winccoa, parsedConfig.dpe);
            // With an alert class that acknowledges CAME and WENT separately, one acknowledgement
            // can leave a state pending, and the type change would then fail
            if (await hasUnacknowledgedStates(winccoa, parsedConfig.dpe)) {
              return createErrorResponse(
                `Alert for ${parsedConfig.dpe} still has unacknowledged states after one acknowledgement ` +
                '(its alert class probably acknowledges CAME and WENT separately). ' +
                'One acknowledgement was made; acknowledge the remaining states and try again. ' +
                'The existing alert was not changed.'
              );
            }
          }
          await deactivateAlert(winccoa, parsedConfig.dpe);
          deactivatedDpe = parsedConfig.dpe;
        }

        let appliedClasses: string[];
        if (isBinary) {
          // An empty list falls back to the default class, like it does for analog alerts
          const alarmClass = parsedConfig.alarmClasses?.[0] ?? 'alert.';
          await configureBinaryAlert(winccoa, parsedConfig.dpe, parsedConfig.direction, alarmClass, parsedConfig.texts);
          appliedClasses = [alarmClass];
        } else {
          targetDpe = parsedConfig.dpe;
          await configureAnalogAlert(winccoa, parsedConfig.dpe, analogRanges!, progress);
          appliedClasses = selectAlarmClasses(
            parsedConfig.thresholds!.length,
            parsedConfig.direction,
            parsedConfig.alarmClasses
          );
        }

        console.log('========================================');
        console.log('✓ Alarm Configuration Complete');
        console.log('========================================');

        return createSuccessResponse({
          dpe: parsedConfig.dpe,
          message: 'Alarm configuration set successfully',
          direction: parsedConfig.direction,
          thresholds: parsedConfig.thresholds || null,
          alarmClasses: appliedClasses,
          texts: parsedConfig.texts ?? null,
          hysteresis: parsedConfig.hysteresis ?? null
        });

      } catch (error) {
        let errorMessage = error instanceof Error ? error.message : String(error);
        console.error('========================================');
        console.error('✗ Alarm Configuration Failed');
        console.error('========================================');
        console.error(`Error: ${errorMessage}`);

        if (progress.rangesWritten) {
          // The new configuration was written in full; only activating it failed
          const activateDpe = deactivatedDpe ?? targetDpe!;
          const reactivateError = await reactivateAlert(winccoa, activateDpe);
          errorMessage += reactivateError
            ? `. The new alert configuration was written in full, but activating it failed, also on a second ` +
              `attempt (${reactivateError}); ${activateDpe} has the new configuration but is inactive, activate it`
            : `. The new alert configuration was written in full; activating it failed at first, ` +
              'but a second attempt worked and the alert is active';
        } else if (deactivatedDpe && progress.typeWritten) {
          // The previous ranges were replaced: what gets re-activated is the incomplete new config
          const reactivateError = await reactivateAlert(winccoa, deactivatedDpe);
          errorMessage += reactivateError
            ? `. The new alert type was written but the ranges failed, and re-activating the alert also failed ` +
              `(${reactivateError}); ${deactivatedDpe} has an incomplete, inactive alert configuration, check it`
            : `. The new alert type was written but the ranges failed; the alert was re-activated ` +
              `with an incomplete configuration, check it`;
        } else if (deactivatedDpe) {
          // Do not leave the element without alarm handling: turn the previous alert back on
          const reactivateError = await reactivateAlert(winccoa, deactivatedDpe);
          errorMessage += reactivateError
            ? `. Re-activating the previous alert also failed (${reactivateError}); ` +
              `${deactivatedDpe} has no active alert handling`
            : `. The previous alert configuration was not changed; alert handling for ${deactivatedDpe} ` +
              'was turned back on';
        } else if (progress.typeWritten && targetDpe) {
          errorMessage += `. The alert type was written but the ranges failed; ${targetDpe} has an incomplete, ` +
            'inactive alert configuration, check it or remove it with alarm-delete';
        }

        return createErrorResponse(`Failed to set alarm configuration: ${errorMessage}`);
      }
    }
  );

  return 1; // Number of tools registered
}
