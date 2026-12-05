// C5: cook mode's readout is on until the person turns it off (product decision of 20.11.2026),
// and the choice is remembered on this device. Storage may be missing or throw (private mode,
// blocked site data): then it is on, and a choice holds for this visit only.

export const READOUT_PREF_KEY = 'cookbook.cookReadout';

/** True unless this device's last choice was "off". */
export function readReadoutPref(): boolean {
  try {
    return window.localStorage.getItem(READOUT_PREF_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeReadoutPref(on: boolean): void {
  try {
    window.localStorage.setItem(READOUT_PREF_KEY, on ? 'on' : 'off');
  } catch {
    // not remembered: the choice holds for this visit only
  }
}
