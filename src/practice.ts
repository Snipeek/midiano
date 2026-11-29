// Режим обучения «нажми следующую ноту» (wait-mode): песня стоит на текущем аккорде, пока он не сыгран.
// Без DOM и Tone: решение «правильно / ошибочно / не занимается» принимает одна функция practiceNoteOn,
// её вызывает main.ts из общей точки noteOn (клавиатура ПК и MIDI-клавиатура). Рисование — в planes.ts.
import type { Song, SongNote } from './domain/song';

export type PracticeResult = 'hit' | 'wrong' | 'off';

// Ноты, начавшиеся в этом окне, — один аккорд: нажимаются по очереди или вместе
const CHORD_MS = 60;

export type PracticeState = {
    song: Song | null;
    idx: number;                 // индекс следующей ноты
    waiting: SongNote[];         // текущий аккорд — ноты с общим началом времени
    pressedIdx: Set<number>;     // какие ноты аккорда уже нажаты (индексы внутри waiting)
    mistakes: number;
    finished: boolean;
    wrongAt: number;             // performance.now() последней ошибки — красная вспышка на рулоне
    hitAt: number;               // performance.now() последнего засчитанного аккорда
};

export const practice: PracticeState = {
    song: null, idx: 0, waiting: [], pressedIdx: new Set(), mistakes: 0, finished: false, wrongAt: 0, hitAt: 0,
};

const listeners = new Set<() => void>();
export const onPracticeChange = (fn: () => void): void => { listeners.add(fn); };
export const offPracticeChange = (fn: () => void): void => { listeners.delete(fn); };
const emit = (): void => listeners.forEach(fn => fn());

export const practiceActive = (): boolean => practice.song !== null && !practice.finished;

const takeChord = (): void => {
    const notes = practice.song?.notes ?? [];
    if (practice.idx >= notes.length) { practice.waiting = []; practice.finished = true; return; }
    const t0 = notes[practice.idx].time;
    let k = practice.idx;
    while (k < notes.length && notes[k].time - t0 < CHORD_MS / 1000) k++;
    practice.waiting = notes.slice(practice.idx, k);
    practice.pressedIdx.clear();
}

export function practiceStart(song: Song): void {
    if (!song.notes.length) return;
    practice.song = song; practice.idx = 0; practice.mistakes = 0; practice.finished = false; practice.wrongAt = 0; practice.hitAt = 0;
    takeChord();
    emit();
}

export function practiceStop(): void {
    if (!practice.song) return;
    practice.song = null; practice.waiting = []; practice.pressedIdx.clear();
    emit();
}

/** Нота нажата. 'off' — обучение не идёт (нота играет как обычно), 'wrong' — мимо (не звучит, не продвигает), 'hit' — засчитано. */
export function practiceNoteOn(midi: number, now: number = performance.now()): PracticeResult {
    if (!practiceActive() || !practice.waiting.length) return 'off';
    let found = -1;
    for (let i = 0; i < practice.waiting.length; i++) {
        if (!practice.pressedIdx.has(i) && midi === practice.waiting[i].midi) { found = i; break; }
    }
    if (found < 0) { practice.mistakes++; practice.wrongAt = now; emit(); return 'wrong'; }
    practice.pressedIdx.add(found);
    if (practice.pressedIdx.size >= practice.waiting.length) {
        practice.idx += practice.waiting.length;
        practice.hitAt = now;
        takeChord();
    }
    emit();
    return 'hit';
}

export const practiceProgress = (): { done: number; total: number } => ({
    done: practice.idx, total: practice.song?.notes.length ?? 0,
});
