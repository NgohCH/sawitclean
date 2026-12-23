import type { ReactNode } from 'react';

/** One value in a settings box. Pressing it turns it into an entry, together with every row of the same `group`. */
export interface SettingRow {
  key: string;
  label: string;
  value: ReactNode;
  /** Settings that depend on each other share a group, and are opened and saved together. */
  group?: string;
  /** The person may only look: the value is text, not a button. */
  readOnly?: boolean;
  /** What pressing it does, when that is not editing a value ("Remove"). */
  verb?: string;
}

/** The keys that open when one row is pressed: its whole group, in the order shown, or itself. */
export function rowsOpenedBy(rows: readonly Pick<SettingRow, 'key' | 'group' | 'readOnly'>[], key: string): string[] {
  const row = rows.find((r) => r.key === key);
  if (!row) return [];
  return row.group === undefined ? [key] : rows.filter((r) => r.group === row.group && !r.readOnly).map((r) => r.key);
}

/** True when any of these settings is among the ones being edited; null means the whole form is open. */
export const settingShown = (only: readonly string[] | null, keys: readonly string[]): boolean => only === null || keys.some((k) => only.includes(k));

/** The `data-opener` of a row: the box's own key when it has one value, so that links and checks by box keep working. */
export const rowOpener = (box: string, rows: readonly unknown[], row: string): string => (rows.length === 1 ? box : `${box}/${row}`);
