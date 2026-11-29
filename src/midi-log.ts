// Лог входящих MIDI-сообщений: клавиши (noteon/noteoff), фейдеры и ручки (CC), прочее.
// Пишется в window.midiLog (последние 500) и показывается панелью «MIDI-лог» в правой колонке.
import { Panel } from './ui';
import { ccLabel, CC_FADERS, keyLabDawCcAction, keyLabTempoStep, TRANSPORT_LABELS } from './domain/midi-map';

export type MidiEntry = {
    at: string;        // локальное время HH:MM:SS.mmm
    ms: number;        // performance.now() на момент события
    device: string;    // имя входного устройства
    type: string;      // noteon | noteoff | cc | pitchbend | program | aftertouch | sysex | …
    channel: number | null; // MIDI-канал 1–16 (null — системное сообщение)
    note: number | null;    // номер ноты (0–127)
    noteName: string;  // имя ноты (C4, F#3…), иначе ''
    cc: number | null;       // номер контроллера CC
    value: number | null;    // velocity / значение CC / сырые данные
    raw: number[];     // сырые байты сообщения
};

export const midiLog: MidiEntry[] = [];
const MAX_ENTRIES = 500;
const SHOWN = 60; // строк в панели

declare global {
    interface Window {
        midiLog: MidiEntry[];
        midiLogText: () => string;
        midiLogClear: () => void;
    }
}
window.midiLog = midiLog;

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n: number): string => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);

// Подпись контроллера по карте устройства (domain/midi-map.ts): «пэд 3», «фейдер 5», «мастер», «ручка 2»
const MASTER_FADER_INDEX = CC_FADERS.length - 1;
const ccHint = (cc: number): string => ccLabel(cc, MASTER_FADER_INDEX)

const clock = (ms: number): string => {
    const d = new Date();
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, '0')).join(':')
        + '.' + String(d.getMilliseconds()).padStart(3, '0') + '  +' + (ms / 1000).toFixed(3) + 's';
};

/** Одна строка лога — то, что уходит и в панель, и в буфер обмена. */
export const formatMidi = (e: MidiEntry): string => {
    const ch = e.channel === null ? '' : '  кан ' + e.channel;
    switch (e.type) {
        case 'noteon':  return `${e.at}  ${e.device}  NOTE ON   ${ch}  ${e.noteName} (${e.note})  vel ${e.value}`;
        case 'noteoff': return `${e.at}  ${e.device}  NOTE OFF  ${ch}  ${e.noteName} (${e.note})`;
        case 'cc': {
            const action = keyLabDawCcAction(e.device, e.channel ?? 0, e.cc as number);
            const step = keyLabTempoStep(e.device, e.channel ?? 0, e.cc as number, e.value ?? 64);
            const hint = step === undefined
                ? (action ? TRANSPORT_LABELS[action] : ccHint(e.cc as number))
                : (step === 0 ? 'Темп' : step > 0 ? 'Темп +1 BPM' : 'Темп −1 BPM');
            return `${e.at}  ${e.device}  CC ${String(e.cc).padStart(3)} ${ch}  значение ${e.value}${hint ? '  ← ' + hint : ''}`;
        }
        default:        return `${e.at}  ${e.device}  ${e.type.toUpperCase()} ${ch}  ${e.raw.join(' ')}${e.value !== null ? '  значение ' + e.value : ''}`;
    }
};

export const midiLogText = (): string => midiLog.map(formatMidi).join('\n');
window.midiLogText = midiLogText;

let render: ((e: MidiEntry) => void) | null = null;
let paused = false;

/** Добавить событие в лог (массив + панель). Вызывается из main.ts на каждое сообщение WebMidi. */
export const logMidi = (device: string, e: { data: Uint8Array; message?: { type?: string } }): MidiEntry | null => {
    const d = e.data;
    if (!d || d.length === 0) return null;
    const status = d[0], kind = status & 0xf0;
    const ms = performance.now();
    const entry: MidiEntry = { at: clock(ms), ms, device, type: e.message?.type ?? 'unknown', channel: null, note: null, noteName: '', cc: null, value: null, raw: Array.from(d) };
    // Системные сообщения (0xF0…) не имеют канала; тип берём у webmidi (clock, sysex, start…)
    if (kind < 0xf0) {
        entry.channel = (status & 0x0f) + 1;
        const a = d[1] ?? 0, b = d[2] ?? 0;
        if (kind === 0x90 || kind === 0x80) {
            // noteon с velocity 0 — это отпускание
            entry.type = kind === 0x90 && b > 0 ? 'noteon' : 'noteoff';
            entry.note = a; entry.noteName = noteName(a); entry.value = b;
        } else if (kind === 0xb0) {
            entry.type = 'cc'; entry.cc = a; entry.value = b;
        } else if (kind === 0xe0) {
            entry.type = 'pitchbend'; entry.value = b * 128 + a - 8192;
        } else if (kind === 0xc0) {
            entry.type = 'program'; entry.value = a;
        } else {
            entry.type = kind === 0xa0 ? 'aftertouch' : 'channelpressure'; entry.note = a; entry.noteName = noteName(a); entry.value = b;
        }
    }
    midiLog.push(entry);
    if (midiLog.length > MAX_ENTRIES) midiLog.shift();
    if (render && !paused) render(entry);
    return entry;
};

const clear = (): void => { midiLog.length = 0; list.replaceChildren(); empty.hidden = false; };
window.midiLogClear = clear;

/** Список подключённых входов — строкой над логом (вызывается из main.ts при изменении устройств). */
export const setMidiDevices = (names: string[]): void => {
    devices.textContent = names.length ? 'Входы: ' + names.join(', ') : 'Входы: нет устройств — подключите MIDI и разрешите доступ';
};

const style = document.createElement('style');
style.textContent = `
.ml-list{flex:1 1 0;min-height:60px;overflow-y:auto;background:var(--bg-input);border-radius:8px;padding:6px 8px;
  font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text);white-space:pre;scrollbar-width:thin}
.ml-list[hidden]{display:none}
.ml-dev{font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ml-empty{color:var(--dim)}
.ml-row{display:flex;gap:6px}
.ml-row .ui-btn{width:auto;flex:1 1 0;justify-content:center;height:30px;font-size:12px}
`;
document.head.append(style);

const panel = Panel('MIDI-лог');
const devices = document.createElement('div'); devices.className = 'ml-dev'; devices.textContent = 'Входы: …';
const list = document.createElement('div'); list.className = 'ml-list'; list.setAttribute('role', 'log'); list.setAttribute('aria-label', 'Журнал MIDI-событий');
const empty = document.createElement('div'); empty.className = 'ml-empty'; empty.textContent = 'Нажмите клавишу или подвигайте фейдер…';
list.append(empty);

const clearBtn = panel.button('Очистить', clear);
const copyBtn = panel.button('Копировать', () => {
    navigator.clipboard?.writeText(midiLogText()).then(() => { copyBtn.setLabel('Скопировано'); setTimeout(() => copyBtn.setLabel('Копировать'), 1200); }).catch(() => {});
});
const pause = panel.toggle('Пауза показа', false, (v: boolean) => { paused = v; });

const row = document.createElement('div'); row.className = 'ml-row'; row.append(clearBtn.el, copyBtn.el);
panel.add(devices); panel.add(list); panel.add(row); panel.add(pause.el);

// Новые строки сверху: последняя нажатая клавиша всегда видна без прокрутки
render = (e: MidiEntry): void => {
    empty.hidden = true;
    const line = document.createElement('div'); line.textContent = formatMidi(e);
    list.prepend(line);
    while (list.children.length > SHOWN + 1) list.lastElementChild?.remove();
};

export const midiLogPanel = panel;
