// Режим обучения «нажми следующую ноту» (wait-mode): песня стоит на текущем аккорде, пока он не сыгран.
// Без DOM и Tone: решение «правильно / ошибочно / не занимается» принимает одна функция practiceNoteOn,
// её вызывает main.ts из общей точки noteOn (клавиатура ПК и MIDI-клавиатура). Рисование — в planes.ts.
// Ноты вне диапазона клавиатуры пользователя (key-range.ts) в аккорде не требуют нажатия — они пропускаются.
import type { Song, SongNote } from './domain/song';
import { inMyRange, onKeyRangeChange } from './key-range';

export type PracticeResult = 'hit' | 'wrong' | 'off';

// Ноты, начавшиеся в этом окне, — один аккорд: нажимаются по очереди или вместе
const CHORD_MS = 60;

export type PracticeState = {
    song: Song | null;
    idx: number;                 // индекс первой ноты СЛЕДУЮЩЕГО аккорда (за текущим)
    chordStart: number;          // индекс первой ноты текущего аккорда
    waiting: SongNote[];         // текущий аккорд — ноты с общим началом времени, которые есть на клавиатуре
    waitingIdx: number[];        // их индексы в song.notes — по ним рулон узнаёт, какая нота ждёт
    pressed: Set<number>;        // какие позиции waiting уже нажаты
    skipped: number;             // ноты вне клавиатуры пользователя — пропущены, нажимать не нужно
    mistakes: number;
    finished: boolean;
    wrongAt: number;             // performance.now() последней ошибки — красная вспышка на рулоне
    hitAt: number;               // performance.now() последнего засчитанного аккорда
};

export const practice: PracticeState = {
    song: null, idx: 0, chordStart: 0, waiting: [], waitingIdx: [], pressed: new Set(), skipped: 0,
    mistakes: 0, finished: false, wrongAt: 0, hitAt: 0,
};

const listeners = new Set<() => void>();
export const onPracticeChange = (fn: () => void): void => { listeners.add(fn); };
export const offPracticeChange = (fn: () => void): void => { listeners.delete(fn); };
const emit = (): void => listeners.forEach(fn => fn());

export const practiceActive = (): boolean => practice.song !== null && !practice.finished;

// Берёт аккорд с practice.chordStart. Аккорд, целиком лежащий вне клавиатуры, перескакивается —
// пока не встретится аккорд с играбельными нотами или песня не кончится.
const takeChord = (): void => {
    const notes = practice.song?.notes ?? [];
    practice.waiting = []; practice.waitingIdx = []; practice.pressed.clear();
    while (practice.chordStart < notes.length) {
        const t0 = notes[practice.chordStart].time;
        let k = practice.chordStart;
        while (k < notes.length && notes[k].time - t0 < CHORD_MS / 1000) k++;
        practice.idx = k;
        for (let i = practice.chordStart; i < k; i++) {
            const n = notes[i];
            if (inMyRange(n.midi)) { practice.waiting.push(n); practice.waitingIdx.push(i); }
            else practice.skipped++;
        }
        if (practice.waiting.length) return;
        practice.chordStart = k;
    }
    practice.finished = true;
}

export function practiceStart(song: Song): void {
    if (!song.notes.length) return;
    practice.song = song; practice.idx = 0; practice.chordStart = 0; practice.skipped = 0;
    practice.mistakes = 0; practice.finished = false; practice.wrongAt = 0; practice.hitAt = 0;
    takeChord();
    emit();
}

export function practiceStop(): void {
    if (!practice.song) return;
    practice.song = null; practice.waiting = []; practice.waitingIdx = []; practice.pressed.clear();
    emit();
}

/** Нота нажата. 'off' — обучение не идёт (нота играет как обычно), 'wrong' — мимо (не звучит, не продвигает), 'hit' — засчитано. */
export function practiceNoteOn(midi: number, now: number = performance.now()): PracticeResult {
    if (!practiceActive() || !practice.waiting.length) return 'off';
    let found = -1;
    for (let i = 0; i < practice.waiting.length; i++) {
        if (!practice.pressed.has(i) && midi === practice.waiting[i].midi) { found = i; break; }
    }
    if (found < 0) { practice.mistakes++; practice.wrongAt = now; emit(); return 'wrong'; }
    practice.pressed.add(found);
    if (practice.pressed.size >= practice.waiting.length) {
        practice.chordStart = practice.idx;
        practice.hitAt = now;
        takeChord();
    }
    emit();
    return 'hit';
}

// Диапазон клавиатуры сменили посреди аккорда — пересобираем текущий аккорд по новым правилам
// (нажатое в нём сбрасывается: иначе аккорд с нотой, ставшей «не моей», не собрать заново).
onKeyRangeChange(() => {
    if (!practice.song || practice.finished) return;
    practice.skipped -= practice.idx - practice.chordStart - practice.waiting.length; // пропущенное в текущем аккорде [chordStart, idx) пересчитается
    takeChord();
    emit();
});

export const practiceProgress = (): { done: number; total: number } => ({
    done: practice.chordStart, total: practice.song?.notes.length ?? 0,
});
