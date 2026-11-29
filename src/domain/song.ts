// Песня для обучения: ноты с высотой (MIDI-номер) и временем в секундах. Без DOM и Tone — можно проверять скриптом.
// Разобранные дорожки → либо песня (мелодические), либо удары для лупера (канал ударных), либо и то и другое.
import { BPM_DEFAULT, clampBpm } from './tempo';
import type { Hit } from './hit';

export type SongNote = { midi: number; time: number; duration: number; velocity: number };
export type SongSource = 'midi' | 'audio';
export type Song = {
    id: number;
    name: string;
    bpm: number;
    notes: SongNote[];
    source: SongSource;
    nameManual?: boolean; // имя, данное человеком — не трогаем при переимпорте
};

export const SEMITONES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// Диапазон импортируемых песен: C0 (MIDI 12) – B7 (MIDI 107).
export const ROLL_MIN_MIDI = 12;
export const ROLL_MAX_MIDI = 107;
export const MAX_SONG_NOTES = 6000;

const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** MIDI-номер → имя («C4», «F#5»). */
export const midiToName = (midi: number): string => SEMITONES[midi % 12] + (Math.floor(midi / 12) - 1);

/** Имя («C4», «Bb3», «F#5») → MIDI-номер; -1 если не разобралось. */
export const midiFromName = (name: string): number => {
    const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name.trim());
    if (!m) return -1;
    const base = SEMI[m[1].toUpperCase()];
    const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
    return 12 * (Number(m[3]) + 1) + base + acc;
};

export const songDuration = (song: Song): number => song.notes.reduce((m, n) => Math.max(m, n.time + n.duration), 0);

/** Оставить только верхний голос: нота выбрасывается, если пока она звучит, звучит более высокая (перекрытие по времени). */
export function filterMelody(notes: SongNote[]): SongNote[] {
    const sorted = [...notes].sort((a, b) => a.time - b.time || a.midi - b.midi);
    const out: SongNote[] = [];
    for (let i = 0; i < sorted.length; i++) {
        const n = sorted[i];
        const end = n.time + n.duration;
        let covered = false;
        for (let j = i + 1; j < sorted.length && sorted[j].time < end; j++) { if (sorted[j].midi > n.midi) { covered = true; break; } }
        if (!covered) out.push(n);
    }
    return out;
}

/** Дорожка в том виде, в котором её отдаёт парсер файла (без привязки к библиотеке). */
export type ImportedNote = Pick<SongNote, 'midi' | 'time' | 'duration' | 'velocity'>;
export type ImportedTrack = { name: string; channel: number; percussion: boolean; notes: ImportedNote[] };
export type ImportSummary = { name: string; notes: number; percussion: boolean };

export type ImportResult = {
    song: Song | null;          // мелодические дорожки (объединены, по времени)
    drumHits: Hit[];            // ударные дорожки → лупер
    bpm: number;
    tracks: ImportSummary[];
    skipped: number;            // ноты вне рулона или сверх лимита
};

const fileTitle = (fileName: string): string => fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Песня';

/** Объединить разобранные дорожки: мелодия → песня, ударные → удары. padOfNote — MIDI-нота → номер пэда (зависит от настройки пэдов). */
export function importTracks(fileName: string, tracks: ImportedTrack[], bpmRaw: number, padOfNote: (midi: number) => number, source: SongSource = 'midi'): ImportResult {
    const bpm = clampBpm(bpmRaw || BPM_DEFAULT);
    const melodic: SongNote[] = [];
    const drumHits: Hit[] = [];
    let skipped = 0;
    const summary: ImportSummary[] = tracks.map(t => ({ name: t.name, notes: t.notes.length, percussion: t.percussion }));

    for (const t of tracks) {
        for (const n of t.notes) {
            if (n.time < 0 || n.duration <= 0) { skipped++; continue; }
            if (t.percussion) {
                drumHits.push({ pad: padOfNote(n.midi), offset: n.time, velocity: n.velocity });
            } else if (n.midi < ROLL_MIN_MIDI || n.midi > ROLL_MAX_MIDI) {
                skipped++;
            } else {
                melodic.push({ midi: n.midi, time: n.time, duration: n.duration, velocity: n.velocity });
            }
        }
    }
    melodic.sort((a, b) => a.time - b.time || a.midi - b.midi);
    drumHits.sort((a, b) => a.offset - b.offset);
    if (melodic.length > MAX_SONG_NOTES) { skipped += melodic.length - MAX_SONG_NOTES; melodic.length = MAX_SONG_NOTES; }

    return {
        song: melodic.length ? { id: Date.now(), name: fileTitle(fileName), bpm, notes: melodic, source } : null,
        drumHits,
        bpm,
        tracks: summary,
        skipped,
    };
}
