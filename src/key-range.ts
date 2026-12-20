// Состояние «клавиатура пользователя»: сколько клавиш на физическом MIDI-пианино.
// Читают practice.ts (ноты вне диапазона не требуется нажимать) и planes.ts (чужие клавиши приглушены).
import { readSetting, writeSetting } from './domain/settings';
import { keyRangeByKeys, inKeyRange, type KeyRange } from './domain/key-range';

const KEY = 'midiano-keys';
const listeners = new Set<() => void>();

export const keyRange: KeyRange = { ...keyRangeByKeys(readSetting<number>(KEY)) };

export const setKeyRange = (keys: number): void => {
    const r = keyRangeByKeys(keys);
    if (r.keys === keyRange.keys) return;
    Object.assign(keyRange, r);
    writeSetting(KEY, r.keys);
    listeners.forEach(fn => fn());
};
export const onKeyRangeChange = (fn: () => void): void => { listeners.add(fn); };

/** Нота есть на клавиатуре пользователя. */
export const inMyRange = (midi: number): boolean => inKeyRange(keyRange, midi);
