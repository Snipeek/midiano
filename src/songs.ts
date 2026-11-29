// Список песен для обучения — в localStorage, тем же транспортом, что и слои/настройки.
import { readSetting, writeSetting } from './domain/settings';
import type { Song } from './domain/song';

const KEY = 'midiano-songs:v1';

const readAll = (): Song[] => { const v = readSetting<unknown>(KEY); return Array.isArray(v) ? v as Song[] : []; };
const writeAll = (v: Song[]): boolean => { try { writeSetting(KEY, v); return true; } catch { return false; } };

let items: Song[] = readAll();
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach(fn => fn());

/** Подписка на изменения списка (добавление, удаление, переименование). */
export const onSongsChange = (fn: () => void): void => { listeners.add(fn); };

export const songs = (): Song[] => items;
export const songById = (id: number): Song | null => items.find(s => s.id === id) ?? null;

/** Добавить песню (новые сверху). Возвращает false, если localStorage не принял (приватный режим / квота). */
export const addSong = (song: Song): boolean => {
    const next = [song, ...items];
    if (!writeAll(next)) return false;
    items = next; emit(); return true;
};

export const removeSong = (id: number): void => {
    items = items.filter(s => s.id !== id); writeAll(items); emit();
};

export const renameSong = (id: number, name: string): void => {
    const s = songById(id); if (!s || !name) return;
    s.name = name; s.nameManual = true; writeAll(items); emit();
};

/** Заменить ноты песни (например, оставить только верхний голос). Возвращает false, если не сохранилось. */
export const updateSongNotes = (id: number, notes: Song['notes']): boolean => {
    const s = songById(id); if (!s) return false;
    s.notes = notes;
    if (!writeAll(items)) return false;
    emit(); return true;
};
