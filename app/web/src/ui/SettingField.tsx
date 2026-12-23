import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { settingShown } from './settingRows.ts';

/** Which settings of a box its form shows now: null for all of them, or the keys opened by pressing one value. */
export const SettingEdit = createContext<{ only: readonly string[] | null; focus: string | null }>({ only: null, focus: null });

/** For a form's parts that belong to several settings, such as a fieldset around them. */
export function useSettingShown(): (...keys: string[]) => boolean {
  const { only } = useContext(SettingEdit);
  return (...keys) => settingShown(only, keys);
}

/** Puts the focus in the setting that was pressed: its ticked choice, else its first control. */
export function focusSetting(within: ParentNode | null): boolean {
  const first = (selector: string) => within?.querySelector<HTMLElement>(selector);
  const el = first('input[type="radio"]:checked:not(:disabled)') ?? first(':is(input, select, textarea):not(:disabled)') ?? first('button:not(:disabled)');
  el?.focus();
  return !!el;
}

/**
 * One setting inside a settings form. It shows when the whole form is open, or when its own value (or one it belongs
 * with) was pressed, and takes the focus when it was the one pressed, also in a form that loads its values first.
 */
export function SettingField({ name, children }: { name: string; children: ReactNode }) {
  const { only, focus } = useContext(SettingEdit);
  const box = useRef<HTMLDivElement>(null);
  const shown = settingShown(only, [name]);
  useEffect(() => {
    if (shown && focus === name) focusSetting(box.current);
  }, [shown, focus, name]);
  return shown ? <div ref={box} className="setting-field" data-setting={name}>{children}</div> : null;
}
