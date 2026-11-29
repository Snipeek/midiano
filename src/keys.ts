// Клавиши компьютера: физические коды (e.code), а не символы — раскладка (рус/англ) не влияет.
// Подпись на пэде — буква английской раскладки; таблицы общие для ввода (main.ts) и рулона (planes.ts).

export const KEY_WHITE = { KeyA: 'C4', KeyS: 'D4', KeyD: 'E4', KeyF: 'F4', KeyG: 'G4', KeyH: 'A4', KeyJ: 'B4', KeyK: 'C5', KeyL: 'D5', Semicolon: 'E5', Quote: 'F5' };
export const KEY_BLACK = { KeyW: 'C#4', KeyE: 'D#4', KeyT: 'F#4', KeyY: 'G#4', KeyU: 'A#4', KeyO: 'C#5', KeyP: 'D#5', BracketRight: 'F#5' };
// барабаны: z x c v b n m , . — пэды 1–8 подряд (девятая клавиша — снова 1-й пэд)
export const KEY_DRUMS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period'];

// Символ английской раскладки для подписи на клавише: KeyA → A, Semicolon → ;
const KEY_CHAR: Record<string, string> = { Semicolon: ';', Quote: "'", BracketRight: ']', Comma: ',', Period: '.' };
export const keyChar = (code: string): string => KEY_CHAR[code] ?? code.replace(/^Key/, '');
