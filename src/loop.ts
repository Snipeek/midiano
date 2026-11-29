// Лупер пэдов: записываем удары, стоп → бит крутится по кругу.
// Планировщик свой (lookahead по context.currentTime), чтобы не конфликтовать с Transport метронома.
// Визуал (planes.ts) подписывается на события onLoopHit — лупер ничего не знает о рисовании.
import { context, Draw } from 'tone';
import { playDrum, drumsAllOff } from './drums';
import { barSeconds, beatSeconds, clampBpm, BPM_DEFAULT } from './domain/tempo';
import { cloneHits, type Hit, type LoopSnapshot } from './domain/hit';
import { readSetting, writeSetting } from './domain/settings';

export type LoopState = 'idle' | 'rec' | 'play';

export const loopConfig = { bpm: BPM_DEFAULT, quantize: true, trimEnd: true, volume: 0 };
type LoopConfig = typeof loopConfig;
// Настройки лупера (громкость, квантование, обрезка) запоминаются между сессиями
const CFG_KEY = 'midiano-loop-config';
const saved = readSetting<Partial<LoopConfig>>(CFG_KEY);
if (saved && typeof saved === 'object') {
    if (typeof saved.volume === 'number' && Number.isFinite(saved.volume) && saved.volume >= -24 && saved.volume <= 24) loopConfig.volume = saved.volume;
    if (typeof saved.quantize === 'boolean') loopConfig.quantize = saved.quantize;
    if (typeof saved.trimEnd === 'boolean') loopConfig.trimEnd = saved.trimEnd;
}
export const saveLoopConfig = (): void => writeSetting(CFG_KEY, { volume: loopConfig.volume, quantize: loopConfig.quantize, trimEnd: loopConfig.trimEnd });

const LOOKAHEAD = 0.2; // с — на сколько вперёд планируем удары
const TICK = 50; // мс

export const loop: {
    state: LoopState;
    hits: Hit[];   // { pad, offset (с от начала лупа), velocity }
    length: number; // с
    bpm: number;    // темп, при котором записаны/пересчитаны hits и length
    playStart: number; // context.currentTime начала текущего прохода
} = {
    state: 'idle',
    hits: [],
    length: 0,
    bpm: BPM_DEFAULT,
    playStart: 0,
};

let recStart = 0;      // performance.now() первого удара (или начала прохода при овердабе)
let timer: ReturnType<typeof setInterval> | null = null;
let playGen = 0;         // поколение воспроизведения: уже запланированные Draw-вспышки отменить нельзя,
                        // поэтому после стопа они проверяют поколение и молчат
const listeners = new Set<() => void>();
const hitListeners = new Set<(pad: number, velocity: number) => void>();
const notify = (): void => listeners.forEach(fn => fn());

// Текущая фаза лупа для визуала: 0..1 и идет ли воспроизведение (включая овердаб поверх играющего лупа)
export function loopPhase(): { progress: number; active: boolean } | null {
    if (!timer || !loop.length) return null;
    const t = context.currentTime - loop.playStart;
    if (t < 0) return { progress: 0, active: false };
    return { progress: (t % loop.length) / loop.length, active: true };
}

export function onLoopChange(fn: () => void): void { listeners.add(fn); }
// Подписка на удары лупа в момент их звучания (для вспышек на дорожке пэдов)
export function onLoopHit(fn: (pad: number, velocity: number) => void): void { hitListeners.add(fn); }

// Один проход лупа; fromOffset — с какого места лупа начинаем (после смены темпа продолжаем с той же фазой)
function schedulePass(startAt: number, fromOffset = 0): void {
    loop.playStart = startAt - fromOffset;
    const gen = playGen;
    for (const h of loop.hits) {
        if (h.offset < fromOffset - 1e-6) continue;
        const t = startAt + h.offset - fromOffset;
        playDrum(h.pad, h.velocity, t, loopConfig.volume);
        // Draw срабатывает на Draw.anticipation (в Tone 15 — 0.008 с) раньше времени t: картинка чуть
        // вспыхивала до звука. Сдвигаем на anticipation, чтобы визуал ложился на время удара (±1 кадр).
        Draw.schedule(() => { if (gen === playGen) hitListeners.forEach(fn => fn(h.pad, h.velocity)); }, t + (Draw.anticipation || 0));
    }
}

function startPlayback(fromProgress = 0, keepState = false): void {
    stopTimer();
    const skip = fromProgress * loop.length;
    let next = context.currentTime + 0.05;
    schedulePass(next, skip);
    next += loop.length - skip;
    // keepState — только при смене темпа: там state не трогаем (овердаб продолжает запись)
    if (!keepState) loop.state = 'play';
    timer = setInterval(() => {
        // Пока аудиоконтекст приостановлен, время не идёт — ничего не планируем
        while (next < context.currentTime + LOOKAHEAD) {
            schedulePass(next);
            next += loop.length;
        }
    }, TICK);
}

function stopTimer(): void { if (timer) clearInterval(timer); timer = null; playGen++; }

// Кнопка «Луп»: idle → запись; запись → стоп и воспроизведение; воспроизведение → стоп
export function loopToggle(): void {
    if (loop.state === 'idle' || loop.state === 'play') {
        if (context.state !== 'running') {
            console.warn('Луп: сначала кликните по странице, чтобы включить звук');
            return;
        }
        // Если луп уже играл — это овердаб: новые удары лягут поверх по фазе
        recStart = loop.state === 'play' ? performance.now() - (loopPhase()?.progress ?? 0) * loop.length * 1000 : 0;
        if (loop.state === 'idle') { loop.hits = []; loop.length = 0; }    loop.state = 'rec';
    } else if (loop.state === 'rec') {
        finishRecording();
    }
    notify();
}

export function loopClear(): void {
    stopTimer();
    drumsAllOff();
    loop.state = 'idle';
    loop.hits = [];
    loop.length = 0;
    notify();
}

// Выбрать сохранённый луп в «Дорожках»: загрузить в лупер без запуска
export function loopSelect(snap: LoopSnapshot): void {
    stopTimer();
    drumsAllOff();
    loop.hits = cloneHits(snap.hits ?? []);
    loop.length = snap.length || 0;
    loop.bpm = snap.bpm || loopConfig.bpm;
    loop.state = 'idle';
    notify();
}

// Запустить выбранный луп (если он не пуст и звук включён)
export function loopPlay(): void {
    if (!loop.hits.length) return;
    if (context.state !== 'running') { console.warn('Луп: сначала кликните по странице, чтобы включить звук'); return; }
    startPlayback();
    notify();
}

// Остановить, сохранив содержимое лупа: запись → как «Стоп» (финиш и пуск), воспроизведение → пауза
export function loopStop(playAfterRecording = true): void {
    if (loop.state === 'rec') { finishRecording(playAfterRecording); return; }
    if (loop.state !== 'play') return;
    stopTimer();
    drumsAllOff();
    loop.state = 'idle';
    notify();
}

// Удар по пэду во время записи
export function loopHit(pad: number, velocity: number): void {
    if (loop.state !== 'rec') return;
    const now = performance.now();
    if (!recStart) recStart = now; // первый удар открывает запись — луп начинается с него
    let offset = (now - recStart) / 1000;
    if (loop.length) offset = offset % loop.length; // овердаб в существующий луп
    loop.hits.push({ pad, offset, velocity });
}

function finishRecording(play = true): void {
    if (!loop.hits.length) { stopTimer(); loop.state = 'idle'; notify(); return; }
    const raw = (performance.now() - recStart) / 1000;
    // Темп сетки: новый луп — по интервалам между ударами (и ползунок темпа показывает его);
    // овердаб — по темпу существующего лупа
    const fresh = !loop.length;
    const bpm = fresh ? (recordingBpm() || loopConfig.bpm) : loop.bpm;
    if (loopConfig.quantize && bpm >= 40) {
        // Удары — по сетке 16-х
        const bar = barSeconds(bpm);
        const step = bar / 16;
        for (const h of loop.hits) h.offset = Math.round(h.offset / step) * step;
        // Длина: целое число тактов. «Ровно» — от последнего удара + одна доля (без пустого хвоста до кнопки Стоп);
        // иначе — от первого удара до Стоп, как раньше
        const last = Math.max(...loop.hits.map(h => h.offset));
        const end = loopConfig.trimEnd ? last + beatSeconds(bpm) : raw;
        loop.length = Math.max(bar, Math.ceil((end + 0.02) / bar) * bar);
        for (const h of loop.hits) if (h.offset >= loop.length) h.offset -= loop.length;
    } else if (!loop.length) {
        loop.length = raw + 0.1;
    }
    loop.hits.sort((a, b) => a.offset - b.offset);
    if (fresh) { loop.bpm = bpm; loopConfig.bpm = bpm; }
    if (play) startPlayback();
    else {
        stopTimer();
        drumsAllOff();
        loop.state = 'idle';
    }
    notify();
}

// Единый темп (как Tempo в Logic): луп пересчитывается под него — удары сдвигаются, длина меняется,
// и если луп играл — продолжает с той же фазы уже в новом темпе
export function setLoopBpm(bpm: number): void {
    bpm = clampBpm(bpm);
    loopConfig.bpm = bpm;
    if (!loop.length) { loop.bpm = bpm; notify(); return; }
    if (bpm === loop.bpm) { notify(); return; }
    const phase = loopPhase();
    const progress = phase ? phase.progress : 0;
    const k = loop.bpm / bpm;
    for (const h of loop.hits) h.offset *= k;
    loop.length *= k;
    loop.bpm = bpm;
    if (timer) {
        stopTimer();
        drumsAllOff();
        startPlayback(progress, true); // state не трогаем: играл — играет, овердаб — продолжает запись
    }
    notify();
}

// Снимок текущего лупа (для сохранения в «Дорожках») и загрузка сохранённого в лупер
export function loopSnapshot(): LoopSnapshot {
    return { hits: cloneHits(loop.hits), length: loop.length, bpm: loop.bpm };
}
export function loopLoad(snap: LoopSnapshot): void {
    stopTimer(); drumsAllOff();
    loop.hits = cloneHits(snap.hits ?? []);
    loop.length = snap.length; loop.bpm = snap.bpm;
    loopConfig.bpm = snap.bpm;
    startPlayback(0, true);
    notify();
}

// BPM по интервалам между ударами текущей записи: медиана, приведённая в диапазон 60–200
function recordingBpm(): number {
    if (loop.hits.length < 3) return 0;
    const offsets = loop.hits.map(h => h.offset).sort((a, b) => a - b);
    const intervals: number[] = [];
    for (let i = 1; i < offsets.length; i++) {
        const d = offsets[i] - offsets[i - 1];
        if (d >= 0.05 && d <= 2) intervals.push(d);
    }
    if (!intervals.length) return 0;
    intervals.sort((a, b) => a - b);
    let bpm = 60 / intervals[Math.floor(intervals.length / 2)];
    while (bpm < 60) bpm *= 2;
    while (bpm > 200) bpm /= 2;
    return Math.round(bpm);
}
