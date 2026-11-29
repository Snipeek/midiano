// Карта MIDI-контроллеров, снятая с лога панели «MIDI-лог» (Arturia KeyLab, режим MIDI).
// Порядок внутри массивов = физический порядок (слева направо); если подпись в панели не совпадает
// с тем, что вы двигаете, — просто поменяйте местами номера CC в нужном массиве.

/** Пэды 1–8: при нажатии шлют 127, при отпускании 0 (это кнопки, а не фейдеры). */
export const CC_PADS: readonly number[] = [20, 21, 22, 23, 24, 25, 26, 27];

/** Фейдеры 1–8 (громкость пэдов) и фейдер 9 (мастер). */
export const CC_FADERS: readonly number[] = [73, 75, 79, 72, 80, 81, 82, 83, 85];

/** Ручки-энкодеры — пока ни к чему не привязаны, только подписываются в логе. */
export const CC_KNOBS: readonly number[] = [74, 71, 76, 77, 93, 18, 19, 16, 17];

export type CcRole = { kind: 'pad' | 'fader' | 'knob'; index: number };

export const ccRole = (cc: number): CcRole | null => {
    const p = CC_PADS.indexOf(cc); if (p >= 0) return { kind: 'pad', index: p };
    const f = CC_FADERS.indexOf(cc); if (f >= 0) return { kind: 'fader', index: f };
    const k = CC_KNOBS.indexOf(cc); if (k >= 0) return { kind: 'knob', index: k };
    return null;
};

/** Человекоческая подпись для лога: «пэд 3 (clap)», «фейдер 5», «мастер», «ручка 2». */
export const ccLabel = (cc: number, masterIndex: number): string => {
    const r = ccRole(cc);
    if (!r) return '';
    if (r.kind === 'pad') return `пэд ${r.index + 1}`;
    if (r.kind === 'fader') return r.index === masterIndex ? 'мастер' : `фейдер ${r.index + 1}`;
    return `ручка ${r.index + 1}`;
};

export type TransportAction = 'record' | 'play' | 'stop' | 'loop' | 'metronome';

const MCU_TRANSPORT: Readonly<Partial<Record<number, TransportAction>>> = {
    0x56: 'loop',
    0x59: 'metronome',
    0x5d: 'stop',
    0x5e: 'play',
    0x5f: 'record',
};

export const isKeyLabTransportPort = (name: string): boolean =>
    /keylab|kl\s+essential/i.test(name) && /mcu|hui|daw|midi\s*in\s*2\b/i.test(name);

export const keyLabTransportAction = (data: ArrayLike<number>): TransportAction | undefined =>
    data.length >= 3 && data[0] === 0x90 && data[2] > 0 ? MCU_TRANSPORT[data[1]] : undefined;

// KeyLab Essential mk3, программа DAW: основной порт MIDI, канал 1.
const KEYLAB_MK3_DAW_CC: Readonly<Partial<Record<number, TransportAction>>> = {
    20: 'stop',
    21: 'play',
    22: 'record',
    27: 'metronome',
};

const isKeyLabDawCc = (port: string, channel: number): boolean =>
    channel === 1 && /(?:keylab|kl)\s+essential\s+\d+\s+mk3\s+midi(?:\s+1)?\s*$/i.test(port);

export const keyLabDawCcAction = (port: string, channel: number, cc: number): TransportAction | undefined =>
    isKeyLabDawCc(port, channel) ? KEYLAB_MK3_DAW_CC[cc] : undefined;

// Энкодер посылает относительные значения вокруг 64 (центр).
export const keyLabTempoStep = (port: string, channel: number, cc: number, value: number): number | undefined =>
    cc === 114 && isKeyLabDawCc(port, channel) ? Math.sign(value - 64) : undefined;

export const TRANSPORT_LABELS: Record<TransportAction, string> = {
    record: 'Record',
    play: 'Play',
    stop: 'Stop',
    loop: 'Loop',
    metronome: 'Metronome',
};
