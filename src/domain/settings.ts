// Персистентность настроек в localStorage: одна точка с обработкой «приватный режим / повреждённое значение».
// Валидация остаётся в модуле-владельце настройки — здесь только транспорт.

/** Прочитать JSON-значение; null — если нет или не разобралось. */
export function readSetting<T = unknown>(key: string): T | null {
    try {
        return JSON.parse(localStorage.getItem(key) || 'null') as T | null;
    } catch {
        return null;
    }
}

export function writeSetting(key: string, value: unknown): void {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* приватный режим */ }
}

/** Прочитать/записать строку без JSON (например, 'midiano-roll-dir'). */
export function readRawSetting(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
}

export function writeRawSetting(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* приватный режим */ }
}
