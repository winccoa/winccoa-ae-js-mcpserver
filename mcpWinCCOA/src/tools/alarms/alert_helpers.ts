/**
 * Alert helpers shared by the alarm tools
 *
 * Reading and changing the state of an existing _alert_hdl config: whether it exists, whether it
 * has unacknowledged states, acknowledging, deactivating and re-activating it.
 */

import {
  DpConfigType,
  DpAlertAckType,
  DpAlertState,
  DpAlertClassAckType
} from '../../types/winccoa/constants.js';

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
 * If the alert is in alarm and the class of the active range acknowledges CAME and WENT separately,
 * return that class name, otherwise null.
 *
 * WinCC OA refuses to change or delete _alert_hdl.._type in that case, even after the CAME is
 * acknowledged ("Config type change failed"), until the alarm has gone and its WENT is acknowledged.
 * _ack_possible does not show it: once the CAME is acknowledged there is nothing to acknowledge until
 * the alarm goes (checked on WinCC OA 3.21.7). Checking before acknowledging avoids acknowledging
 * on behalf of an operator for a change that cannot be made.
 *
 * Read errors return null, so the update is attempted and its own error handling applies.
 */
export async function separateAckAlarmClass(winccoa: any, dpe: string): Promise<string | null> {
  try {
    const state = await winccoa.dpGet(`${dpe}:_alert_hdl.._act_state`);
    if (state !== DpAlertState.DPATTR_ALERTSTATE_APP_NOT_ACK && state !== DpAlertState.DPATTR_ALERTSTATE_APP_ACK) {
      return null;
    }
    const type = await winccoa.dpGet(`${dpe}:_alert_hdl.._type`);
    let classAttribute: string;
    if (type === DpConfigType.DPCONFIG_ALERT_BINARYSIGNAL) {
      classAttribute = `${dpe}:_alert_hdl.._class`;
    } else {
      const range = await winccoa.dpGet(`${dpe}:_alert_hdl.._act_range`);
      if (typeof range !== 'number' || range < 1) return null;
      classAttribute = `${dpe}:_alert_hdl.${range}._class`;
    }
    const alertClass = await winccoa.dpGet(classAttribute);
    if (typeof alertClass !== 'string' || alertClass === '') return null;
    const ackType = await winccoa.dpGet(`${alertClass}:_alert_class.._ack_type`);
    return ackType === DpAlertClassAckType.CAME_AND_WENT_SEPARATELY ? alertClass : null;
  } catch {
    return null;
  }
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
