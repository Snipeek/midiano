// Файл MIDI → песня и/или удары для лупера. Библиотека подключается лениво: в основной бандл не попадает.
import { importTracks, type ImportResult, type ImportedTrack } from './domain/song';
import { padIndex } from './drums';

const MIDI_EXTENSIONS = /\.(mid|midi)$/i;
export const isMidiFile = (file: File): boolean => MIDI_EXTENSIONS.test(file.name) || file.type === 'audio/midi';

function unwrapRiffMidi(data: ArrayBuffer): ArrayBuffer {
    if (data.byteLength < 12) return data;
    const view = new DataView(data);
    if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x524d4944) return data; // RIFF / RMID

    const end = view.getUint32(4, true) + 8;
    if (end > data.byteLength) throw new Error('контейнер RIFF MIDI обрезан');
    for (let start = 12; start + 8 <= end;) {
        const size = view.getUint32(start + 4, true);
        const payload = start + 8;
        const next = payload + size + (size % 2); // RIFF выравнивает блоки по двум байтам
        if (next > end) throw new Error('контейнер RIFF MIDI содержит обрезанный блок');
        if (view.getUint32(start) === 0x64617461) return data.slice(payload, payload + size); // data
        start = next;
    }
    throw new Error('в контейнере RIFF MIDI отсутствует блок data');
}

/** Разобрать байты MIDI (тайминг уже в секундах — пересчёт темпа делает библиотека). */
export async function parseMidiBuffer(fileName: string, data: ArrayBuffer): Promise<ImportResult> {
    const { Midi } = await import('@tonejs/midi');
    const midi = new Midi(unwrapRiffMidi(data));
    const tracks: ImportedTrack[] = midi.tracks.map(t => ({
        name: t.name || `Дорожка ${t.channel + 1}`,
        channel: t.channel,
        // Канал 10 (индекс 9) — ударные по стандарту GM; библиотека помечает это сама
        percussion: t.instrument.percussion || t.channel === 9,
        notes: t.notes.map(n => ({ midi: n.midi, time: n.time, duration: Math.max(0.02, n.duration), velocity: n.velocity })),
    }));
    return importTracks(fileName, tracks, midi.header.tempos[0]?.bpm || 0, padIndex);
}

export async function parseMidiFile(file: File): Promise<ImportResult> {
    return parseMidiBuffer(file.name, await file.arrayBuffer());
}
