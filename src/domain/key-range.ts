// Диапазон физической MIDI-клавиатуры пользователя: сколько на ней клавиш — такие ноты он может нажать.
// Без DOM и localStorage — только таблица типовых компоновок и проверка; состояние — в src/key-range.ts.
export type KeyRange = { keys: number; label: string; low: number; high: number };

// Типовые компоновки «число клавиш · низ–выс» (MIDI-номера). Все начинаются и заканчиваются белой клавишей.
export const KEY_RANGES: readonly KeyRange[] = [
    { keys: 25, label: '25 клавиш · C3–C5', low: 48, high: 72 },
    { keys: 32, label: '32 клавиши · C2–G4', low: 36, high: 67 },
    { keys: 37, label: '37 клавиш · C2–C5', low: 36, high: 72 },
    { keys: 49, label: '49 клавиш · C2–C6', low: 36, high: 84 },
    { keys: 61, label: '61 клавиша · C2–C7', low: 36, high: 96 },
    { keys: 73, label: '73 клавиши · C2–C8', low: 36, high: 108 },
    { keys: 88, label: '88 клавиш · A0–C8', low: 21, high: 108 },
];
export const DEFAULT_KEY_RANGE: KeyRange = KEY_RANGES[KEY_RANGES.length - 1];

/** Компоновка по числу клавиш; неизвестное значение — полное фортепиано. */
export const keyRangeByKeys = (keys: unknown): KeyRange => KEY_RANGES.find(r => r.keys === keys) ?? DEFAULT_KEY_RANGE;

export const inKeyRange = (range: KeyRange, midi: number): boolean => midi >= range.low && midi <= range.high;
