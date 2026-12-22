/**
 * Alert helpers shared by the alarm tools
 *
 * Reading and changing the state of an existing _alert_hdl config: whether it exists, whether it
 * has unacknowledged states, acknowledging, deactivating and re-activating it.
 */

import { DpConfigType, DpAlertAckType } from '../../types/winccoa/constants.js';

/**
 * Check if an alert configuration exists
 */
export async function hasAlertConfig(winccoa: any, dpe: string): Promise<boolean> {
  try {
    const alertType = await winccoa.dpGet(`${dpe}:_alert_hdl.._type`);
    return alertType !== DpConfigType.DPCONFIG_NONE && alertType !== null && alertType !== undefined;
  } catch (error) {
    return false;
  }
}

/**
 * Check if an alert has states that can still be acknowledged (_alert_hdl.._ack_possible).
 *
 * WinCC OA refuses to change _alert_hdl.._type while such states are pending
 * ("Config type change failed").
 */
export async function hasUnacknowledgedStates(winccoa: any, dpe: string): Promise<boolean> {
  return (await winccoa.dpGet(`${dpe}:_alert_hdl.._ack_possible`)) === true;
}

/**
 * Acknowledge the pending states of an alert (single acknowledge).
 *
 * This is an operator action: call it only when the caller asked for it explicitly.
 */
export async function acknowledgeAlert(winccoa: any, dpe: string): Promise<void> {
  await winccoa.dpSetWait(`${dpe}:_alert_hdl.._ack`, DpAlertAckType.DPATTR_ACKTYPE_SINGLE);
}

/**
 * Deactivate an alert configuration. Errors are thrown, not swallowed.
 */
export async function deactivateAlert(winccoa: any, dpe: string): Promise<void> {
  try {
    await winccoa.dpSetWait(`${dpe}:_alert_hdl.._active`, false);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to deactivate alert for ${dpe}: ${message}`);
  }
}

/**
 * Turn an alert back on after a failed update.
 *
 * @returns null when it worked, otherwise the error message (the caller reports it together with
 * the original error).
 */
export async function reactivateAlert(winccoa: any, dpe: string): Promise<string | null> {
  try {
    await winccoa.dpSetWait(`${dpe}:_alert_hdl.._active`, true);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
