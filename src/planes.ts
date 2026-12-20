// Клавиатурный рулон: каждая нажатая нота — вертикальная полоса в своей колонке, уезжающая вверх.
// Внизу — дорожка пэдов: 8 клеток, вспышка при ударе, полоса лупа с отметками ударов.
import { KEY_WHITE, KEY_BLACK, KEY_DRUMS, keyChar } from './keys';
import { loop, loopPhase, onLoopHit } from './loop';
import { PAD_COUNT, PAD_LABELS, padColor } from './domain/pads';
import { barSeconds, BPM_DEFAULT } from './domain/tempo';
import { embedded, readRawSetting, writeRawSetting } from './domain/settings';
import { onPracticeChange, practice, practiceActive, practiceProgress, practiceStop, type PracticeResult } from './practice';
import { midiFromName, ROLL_MIN_MIDI } from './domain/song';
import { keyRange, onKeyRangeChange, inMyRange } from './key-range';

export type RollDirection = 'up' | 'left';
type PadFlash = { time: number; velocity: number };
// Запись истории рулона: всё, что не меняется между кадрами (колонка, цвет), считается один раз при noteon
export type NoteItem = {
    note: string; duration: number; startTime: number; endTime: number; velocity: number;
    col: number; hue: number; body: string; glow: string; head: string; heldOnly: boolean;
};
type NoteInput = Pick<NoteItem, 'note' | 'duration' | 'startTime' | 'endTime' | 'velocity'> & {
    midi?: number; practiceResult?: PracticeResult;
};

const history: NoteItem[] = [];

// Маркер «нота ещё держится»: noteoff ещё не приходил, duration = HELD_DURATION
export const HELD_DURATION = 1000000;
const isHeld = (item: NoteItem): boolean => item.duration >= HELD_DURATION;

// Направление рулона: 'up' — ноты едут снизу вверх (по умолчанию), 'left' — справа налево.
// ('right' — устаревшее значение «слева направо», читаем как 'left').
const DIR_KEY = 'midiano-roll-dir';
export const rollConfig: { direction: RollDirection } = { direction: ['right', 'left'].includes(readRawSetting(DIR_KEY) ?? '') ? 'left' : 'up' };
export const setRollDirection = (dir: string): void => {
    rollConfig.direction = dir === 'left' ? 'left' : 'up';
    writeRawSetting(DIR_KEY, rollConfig.direction);
    resizeCanvas();
    idle = false;
};

const PIXELS_PER_MS = 0.1; // Масштаб времени (1ms = 0.1px) → 100 px/с
const FADE_PX = 80; // Ноты плавно тают у верхнего края
const LABEL_MIN_WIDTH = 26; // Минимальная ширина колонки для подписи ноты
const MAX_DPR = 2; // Выше 2x рендерить нет смысла — только дороже

// Всё, что не меняется между кадрами (индекс колонки, цвет), считаем один раз при noteon.
// В кадре остаются только позиции — это дешёвые арифметические операции.
const SEMITONES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];
const FIRST_OCTAVE = Math.floor(ROLL_MIN_MIDI / SEMITONES.length) - 1;
const OCTAVES = 9; // От C0 до B8
const TOTAL_KEYS = SEMITONES.length * OCTAVES;

export const pushHistory = ({ midi, practiceResult = 'off', ...item }: NoteInput): ((updates: Partial<NoteItem>) => void) => {
    const col = (midi ?? midiFromName(item.note)) - ROLL_MIN_MIDI;
    if (col < 0 || col >= TOTAL_KEYS) return () => {};
    const hue = (col % SEMITONES.length) * 30;
    // Тяжесть нажатия → насыщенность; светлота фиксирована, чтобы оттенок ноты читался даже на forte
    const v = Math.min(1, Math.max(0, item.velocity || 0));
    const sat = 45 + v * 45;
    const entry: NoteItem = {
        ...item, col, hue, heldOnly: practiceResult !== 'off',
        body: practiceResult === 'wrong' ? '#ff5252' : `hsla(${hue}, ${sat}%, 58%, 0.95)`,
        glow: `hsla(${hue}, ${sat}%, 60%, 0.22)`,
        head: `hsla(${hue}, 100%, 84%, 1)`,
    };
    history.push(entry);

    return (updates: Partial<NoteItem>) => {
        Object.assign(entry, updates)
    }
}

// Ноты, ушедшие за верх экрана, больше не видны — удаляем их из истории.
// Удерживаемая нота ещё рисуется (endTime не установлен) — её не трогаем.
function pruneHistory(now: number, viewHeight: number): void {
    // Длина оси времени зависит от направления рулона
    const visibleMs = (rollConfig.direction === 'up' ? viewHeight : viewWidth) / PIXELS_PER_MS;
    let w = 0;
    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        if (isHeld(item) || (!item.heldOnly && now - item.endTime < visibleMs)) history[w++] = item;
    }
    history.length = w;
}

const canvas = document.createElement('canvas');
document.body.appendChild(canvas);

canvas.style.position = 'fixed';
canvas.style.top = '0';
canvas.style.left = '0';
canvas.style.width = '100vw'; // уточняется в resizeCanvas: справа остаётся место под панель контролов
canvas.style.height = '100vh';
canvas.style.zIndex = '-1';
canvas.style.backgroundColor = '#07080c';

const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;

// DEV: показываем ошибку в заголовке вкладки — консоль из встроенного браузера не видна
// Ошибка показывается на 6 секунд и заголовок возвращается: «прилипший» ERR маскировал состояние приложения
if (import.meta.env.DEV) {
    let titleTimer: number | undefined;
    const flash = (msg: unknown): void => {
        console.warn(msg);
        document.title = 'ERR: ' + msg;
        clearTimeout(titleTimer);
        titleTimer = window.setTimeout(() => { document.title = 'Midiano'; }, 6000);
    };
    window.addEventListener('error', (e) => flash(e.message));
    window.addEventListener('unhandledrejection', (e) => flash((e.reason && e.reason.message) || e.reason));
}

let viewWidth = 0;
let viewHeight = 0;
let keyWidth = 0; // Ширина колонки БЕЛОЙ ноты (ширина при 'up', высота при 'right'); чёрная — уже, как на пианино
// Раскладка колонок как у пианино: октава = 7 широких белых + 5 узких чёрных (KB_BLACK_W_RATIO от белой),
// поэтому чёрная колонка лежит ровно между соседними белыми. COL_X[i]/COL_W[i] — начало и размер колонки ноты i.
const KB_BLACK_W_RATIO = 0.6;
const COL_X = new Float64Array(TOTAL_KEYS + 1);
const COL_W = new Float64Array(TOTAL_KEYS);
const colX = (col: number): number => COL_X[col];
const colW = (col: number): number => COL_W[col];
let labelFont = '12px monospace';
let background: HTMLCanvasElement | null = null; // Статичный слой: колонки чёрных клавиш и границы октав
let idle = true; // Экран чист — пока не появится нота, рисовать нечего

// Дорожка пэдов: 8 клеток внизу, каждая вспыхивает на PAD_FLASH_MS при ударе.
// Над клетками — полоса лупа: отметки записанных ударов и бегущая голова воспроизведения.
const PAD_FLASH_MS = 250;
const LOOP_BAR_H = 8;
const padFlash: (PadFlash | null)[] = new Array<PadFlash | null>(PAD_COUNT).fill(null);
let padLaneVisible = false;

// Клавиатура у «края сейчас»: при 'up' — внизу (колонки = колонки нот, чёрные свисают сверху, номер октавы над C),
// при 'left' — справа (дорожки = дорожки нот, чёрные прижаты к левому краю клавиатуры, номер октавы левее C).
// Чёрные клавиши — «таблетки» с одним плоским концом (прижат к дальнему от «сейчас» краю), как в референсе.
const KB_KEY_H = 61;
const KB_LABEL_H = 14;
const KB_BLACK_RATIO = 0.62; // доля длины чёрной клавиши от белой
const kbHeight = (): number => (rollConfig.direction === 'left' ? 0 : KB_KEY_H + KB_LABEL_H);
const kbWidth = (): number => (rollConfig.direction === 'left' ? KB_KEY_H + KB_LABEL_H : 0);
const kbBlackSize = (): number => Math.max(3, keyWidth * KB_BLACK_W_RATIO); // толщина чёрной клавиши поперёк = её колонка

// ---- Режим обучения: будущие ноты песни едут к клавиатуре и останавливаются на ней ----
// Подпись показываем только для MIDI-нот, доступных на клавиатуре компьютера.
const KEY_LABEL = new Map<number, string>();
for (const [code, name] of [...Object.entries(KEY_WHITE), ...Object.entries(KEY_BLACK)]) {
    const m = midiFromName(name); if (m >= 0) KEY_LABEL.set(m, keyChar(code));
}
// Время песни, которое показывает рулон: сглаженно догоняет время текущего аккорда — после нажатия
// следующий аккорд плавно подъезжает к клавиатуре и останавливается на ней
let practiceT: number | null = null;
let practiceFrameAt = 0;
const PRACTICE_TAU = 0.12; // с, постоянная сглаживания
const WRONG_FLASH_MS = 350;
const noteHue = (midi: number): number => (midi % SEMITONES.length) * 30;

function drawPractice(ctx: CanvasRenderingContext2D, now: number): void {
    const song = practice.song; if (!song) return;
    const horiz = rollConfig.direction === 'left';
    const target = practice.waiting.length ? practice.waiting[0].time : (song.notes[Math.max(0, practice.idx - 1)]?.time ?? 0) + 1;
    if (practiceT === null) practiceT = target;
    else { const dt = Math.min(0.1, Math.max(0, (now - practiceFrameAt) / 1000)); practiceT += (target - practiceT) * (1 - Math.exp(-dt / PRACTICE_TAU)); }
    practiceFrameAt = now;
    const wrong = practiceActive() && now - practice.wrongAt < WRONG_FLASH_MS;
    const px = PIXELS_PER_MS * 1000; // px в секунду
    ctx.font = labelFont;

    for (let i = practice.chordStart; i < song.notes.length; i++) {
        const n = song.notes[i];
        const d = (n.time - practiceT) * px; // расстояние от линии «сейчас» (клавиатура)
        if (d > (horiz ? viewWidth : viewHeight)) break;
        const len = Math.max(0.08, n.duration) * px;
        const pos = practice.waitingIdx.indexOf(i);
        const isWaiting = pos >= 0;
        const pressed = isWaiting && practice.pressed.has(pos);
        // Ноты вне клавиатуры пользователя — полупрозрачные призраки без маркера и подписи: их нажимать не нужно
        const mine = inMyRange(n.midi);
        const hue = isWaiting && wrong ? 0 : noteHue(n.midi);
        const col = n.midi - ROLL_MIN_MIDI;
        const body = isWaiting
            ? `hsla(${hue}, 70%, ${wrong ? 50 : 60}%, ${pressed ? 0.35 : 1})`
            : `hsla(${hue}, 45%, 65%, 0.5)`;
        ctx.globalAlpha = mine ? 1 : 0.3;

        if (!horiz) {
            const bottom = viewHeight - kbHeight() - Math.max(0, d);
            const top = bottom - len;
            if (top > viewHeight || bottom < 0) continue;
            const y = Math.max(0, top), h = bottom - y;
            const x = colX(col), cw = colW(col), w = cw - Math.min(4, cw * 0.2), bx = x + (cw - w) / 2;
            if (isWaiting && !pressed) { ctx.fillStyle = `hsla(${hue}, 60%, 60%, 0.25)`; ctx.fillRect(x - 2, y, cw + 4, h); }
            ctx.fillStyle = body;
            ctx.beginPath(); ctx.roundRect(bx, y, w, h, Math.min(3, w / 2)); ctx.fill();
            ctx.globalAlpha = 1;
            if (isWaiting && !pressed) {
                ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(bx, bottom - 4, w, 4, 2); ctx.fill();
                const kl = KEY_LABEL.get(n.midi);
                if (kl && w >= 10 && h > 14) {
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)'; ctx.font = `600 ${Math.max(11, Math.min(16, keyWidth * 0.6)).toFixed(0)}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
                    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
                    ctx.fillText(kl, bx + w / 2, bottom - 6);
                    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = labelFont;
                }
            }
        } else {
            const edge = viewWidth - kbWidth() - Math.max(0, d);
            const tail = edge - len;
            if (edge < 0 || tail > viewWidth) continue;
            const l = Math.max(0, tail), w = edge - l;
            if (w <= 0) continue;
            const y = colX(col), cw = colW(col), h = cw - Math.min(4, cw * 0.2), by = y + (cw - h) / 2;
            if (isWaiting && !pressed) { ctx.fillStyle = `hsla(${hue}, 60%, 60%, 0.25)`; ctx.fillRect(l, y - 2, w, cw + 4); }
            ctx.fillStyle = body;
            ctx.beginPath(); ctx.roundRect(l, by, w, h, Math.min(3, h / 2)); ctx.fill();
            ctx.globalAlpha = 1;
            if (isWaiting && !pressed) {
                ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(edge - 4, by, 4, h, 2); ctx.fill();
                const kl = KEY_LABEL.get(n.midi);
                if (kl && w > 14 && h >= 10) {
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                    ctx.fillText(kl, edge - 10, by + h / 2);
                    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
                }
            }
        }
    }
}

// Строка статуса над клавиатурой: название, прогресс, ошибки, ■ — стоп (то же место, что подсказка новичка)
let hudEl: HTMLElement | null = null;
let hudTitle: HTMLElement;
let hudProgress: HTMLElement;
let hudMistakes: HTMLElement;
let hudComplete: HTMLElement;
function renderPracticeHud(): void {
    const song = practice.song;
    if (!song) {
        if (hudEl) hudEl.hidden = true;
        practiceT = null;
        idle = false;
        return;
    }
    if (!hudEl) {
        const style = document.createElement('style');
        style.textContent = `.practice-hud{position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:1002;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 14px;border-radius:12px;
  background:rgba(23,25,32,.9);border:1px solid var(--line-strong);color:var(--text);font:500 13px/1.4 -apple-system,Arial,sans-serif;white-space:nowrap;box-sizing:border-box;max-width:calc(100vw - 16px);overflow:hidden}
  .practice-hud[hidden]{display:none}.practice-hud.ph-finished{top:64px}.practice-hud b{font-weight:600;overflow:hidden;text-overflow:ellipsis;max-width:40vw}
  .practice-hud .ph-sep{color:var(--muted)}.practice-hud .ph-miss{color:#ff8a80}.practice-hud .ph-ok{color:#8ee6a8}
  .practice-hud .ph-miss:empty,.practice-hud .ph-ok:empty,.practice-hud .ph-sep:empty{display:none}
  .practice-hud button{height:28px;padding:0 12px;border:0;border-radius:8px;background:var(--bg-control);color:var(--text);font:600 12px -apple-system,Arial,sans-serif;cursor:pointer}
  .practice-hud button:hover{background:#2a2e39}`;
        document.head.append(style);
        hudEl = document.createElement('div'); hudEl.className = 'practice-hud'; hudEl.setAttribute('aria-live', 'polite');
        const mk = (cls: string, text: string): HTMLElement => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
        hudTitle = document.createElement('b');
        hudProgress = mk('', '');
        hudComplete = mk('ph-ok', '');
        hudMistakes = mk('ph-miss', '');
        const stop = document.createElement('button'); stop.type = 'button'; stop.textContent = '■ Стоп';
        stop.addEventListener('click', practiceStop);
        hudEl.append(hudTitle, mk('ph-sep', '·'), hudProgress, hudComplete, hudMistakes, stop);
        document.body.append(hudEl);
    }
    const { done, total } = practiceProgress();
    hudTitle.textContent = song.name;
    hudTitle.title = song.name;
    hudProgress.textContent = `${done} / ${total}`;
    hudEl.classList.toggle('ph-finished', practice.finished);
    hudMistakes.textContent = practice.mistakes ? `${practice.mistakes} ош.` : '';
    hudComplete.textContent = practice.finished ? 'Сыграно!' : practice.skipped ? `${practice.skipped} вне клавиатуры` : '';
    hudEl.hidden = false;
}
onPracticeChange(renderPracticeHud);
// Сменили число клавиш — клавиатура рулона перерисовывается (чужие клавиши приглушены по-новому)
onKeyRangeChange(() => { resizeCanvas(); idle = false; });

export const hitPad = (idx: number, velocity = 1): void => {
    padFlash[idx] = { time: performance.now(), velocity: Math.min(1, Math.max(0.1, velocity)) };
    padLaneVisible = true;
    idle = false;
};
// Вспышки ударов играющего лупа — в момент их звучания. Подписка здесь, а не импорт в loop.ts: без цикла модулей
onLoopHit(hitPad);

const padLaneActive = (): boolean =>
    (padLaneVisible && padFlash.some(f => f && performance.now() - f.time < PAD_FLASH_MS)) || loop.state === 'play';

function drawPadLane(now: number): void {
    if (!padLaneVisible && loop.state === 'idle') return;
    const gap = 6;
    const cell = Math.min(64, (viewWidth - 300) / PAD_COUNT) - gap;
    const laneW = PAD_COUNT * (cell + gap) - gap;
    // По центру рулона (между сайдбарами) и не вылезать за правый край
    const x0 = Math.min((viewWidth - laneW) / 2, Math.max(0, viewWidth - laneW));
    const y = viewHeight - kbHeight() - cell - 16;
    const barY = y - LOOP_BAR_H - 8;

    // Полоса лупа: показываем, когда идёт запись или есть луп
    if (loop.state !== 'idle' && (loop.length || loop.state === 'rec')) {
        const len = loop.length || barSeconds(BPM_DEFAULT); // пока длина не известна — один такт
        ctx.fillStyle = loop.state === 'rec' ? 'rgba(255, 80, 80, 0.25)' : 'rgba(90, 220, 130, 0.25)';
        ctx.beginPath();
        ctx.roundRect(x0, barY, laneW, LOOP_BAR_H, 4);
        ctx.fill();
        // Отметки ударов: x = позиция в лупе, цвет = пэд
        for (const h of loop.hits) {
            const x = x0 + (h.offset / len) * laneW;
            ctx.fillStyle = padColor(h.pad);
            ctx.fillRect(x - 1.5, barY - 3, 3, LOOP_BAR_H + 6);
        }
        const phase = loopPhase();
        if (phase && phase.active) { // голова воспроизведения
            ctx.fillStyle = '#fff';
            ctx.fillRect(x0 + phase.progress * laneW - 1, barY - 4, 2, LOOP_BAR_H + 8);
        }
        if (loop.state === 'rec') { // мигающая точка записи
            ctx.fillStyle = `rgba(255, 60, 60, ${(0.5 + 0.5 * Math.sin(now / 120)).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(x0 - 12, barY + LOOP_BAR_H / 2, 4, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    for (let i = 0; i < PAD_COUNT; i++) {
        const x = x0 + i * (cell + gap);
        ctx.beginPath();
        ctx.roundRect(x, y, cell, cell, 6);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.fill();
        const f = padFlash[i];
        if (f && now - f.time < PAD_FLASH_MS) {
            const k = 1 - (now - f.time) / PAD_FLASH_MS; // яркость вспышки 1 → 0
            ctx.fillStyle = padColor(i, +((k * (0.35 + 0.65 * f.velocity)).toFixed(3)));
            ctx.fill();
        }
        if (cell >= 40) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
            ctx.font = `${Math.round(cell * 0.22)}px monospace`;
            ctx.textBaseline = 'bottom';
            ctx.fillText(PAD_LABELS[i], x + 5, y + cell - 5);
            // Буква компьютерной клавиши (англ. раскладка) справа сверху квадратика: Z X C V B N M , .
            ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.font = `600 ${Math.round(cell * 0.3)}px -apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif`;
            ctx.textAlign = 'right';
            ctx.textBaseline = 'top';
            ctx.fillText(keyChar(KEY_DRUMS[i]), x + cell - 5, y + 5);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        }
    }
}

// Колонки и разметка не меняются между кадрами — рисуем их один раз в offscreen-canvas
function buildBackground(dpr: number): HTMLCanvasElement {
    const bg = document.createElement('canvas');
    bg.width = canvas.width;
    bg.height = canvas.height;
    const b = bg.getContext('2d') as CanvasRenderingContext2D;
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.fillStyle = '#07080c';
    b.fillRect(0, 0, viewWidth, viewHeight);

    // При 'up' полосы вертикальные (ось времени — высота), при 'right' — горизонтальные (ось — ширина)
    const horizontal = rollConfig.direction === 'left';
    const span = horizontal ? viewWidth : viewHeight;

    for (let i = 0; i < TOTAL_KEYS; i++) {
        const p = Math.round(COL_X[i]);
        if (IS_BLACK[i % SEMITONES.length]) {
            b.fillStyle = 'rgba(255, 255, 255, 0.03)';
            if (horizontal) b.fillRect(0, p, span, Math.ceil(COL_W[i])); else b.fillRect(p, 0, Math.ceil(COL_W[i]), span);
        }
        if (i % SEMITONES.length === 0) {
            b.fillStyle = 'rgba(255, 255, 255, 0.10)';
            if (horizontal) b.fillRect(0, p, span, 1); else b.fillRect(p, 0, 1, span);
        }
    }

    drawKeyboard(b);

    return bg;
}

// Геометрия клавиатуры. Ось a — вдоль клавиши от прижатого края (низ при 'up', лево при 'left'), ось t — поперёк, по нотам.
// В референсе каждая октава — единая белая скруглённая пластина, чёрные клавиши — скруглённые «таблетки»,
// прижатые к дальнему от «сейчас» краю, от конца таблетки до края идёт тонкая линия раздела белых клавиш.
const KB_RADIUS = 5; // скругление пластин октавы
const KB_OCT_GAP = 3; // зазор между октавами
type Radii = number | number[];
// Прямоугольник в координатах клавиатуры (a — вдоль, t — поперёк). Порядок радиусов [tl,tr,br,bl] одинаков для обоих режимов.
const kbRect = (c: CanvasRenderingContext2D, a: number, t: number, len: number, size: number, radii: Radii): void => {
    c.beginPath();
    if (rollConfig.direction === 'left') c.roundRect(viewWidth - KB_KEY_H + a, t, len, size, radii as number[]);
    else c.roundRect(t, viewHeight - KB_KEY_H + a, size, len, radii as number[]);
};
// Радиусы таблетки: плоский конец у a = 0, скруглённый у a = len
const kbPillRadii = (r: number): number[] => (rollConfig.direction === 'left' ? [0, r, r, 0] : [0, 0, r, r]);
// Радиусы белой клавиши: скругляем только те углы, что выходят на край пластины октавы (C — у a=0-стороны t, B — у противоположной)
const kbWhiteRadii = (first: boolean, last: boolean): number[] => {
    const r = KB_RADIUS;
    if (rollConfig.direction === 'left') return [first ? r : 0, first ? r : 0, last ? r : 0, last ? r : 0];
    return [first ? r : 0, last ? r : 0, last ? r : 0, first ? r : 0];
};

function drawKeyboard(b: CanvasRenderingContext2D): void {
    const vertical = rollConfig.direction === 'left'; // клавиатура справа, дорожки идут сверху вниз
    const blackSize = kbBlackSize();
    const blackLen = KB_KEY_H * KB_BLACK_RATIO;
    const r = blackSize / 2;
    const pill = kbPillRadii(r);

    for (let o = 0; o < OCTAVES; o++) {
        const t0 = COL_X[o * SEMITONES.length];
        const span = COL_X[(o + 1) * SEMITONES.length] - t0 - KB_OCT_GAP;
        // Белая пластина октавы: лёгкая тень, чтобы клавиатура «лежала» на рулоне, а не сливалась с ним
        b.shadowColor = 'rgba(0, 0, 0, 0.6)';
        b.shadowBlur = 10;
        b.shadowOffsetY = vertical ? 0 : -3;
        b.shadowOffsetX = vertical ? -3 : 0;
        b.fillStyle = '#f7f8fa';
        kbRect(b, 0, t0, KB_KEY_H, span, KB_RADIUS);
        b.fill();
        b.shadowColor = 'transparent';
        b.shadowBlur = 0;
        b.shadowOffsetX = 0;
        b.shadowOffsetY = 0;
        // Номер октавы у клавиши C
        b.fillStyle = 'rgba(255, 255, 255, 0.55)';
        b.font = labelFont;
        b.textAlign = vertical ? 'left' : 'center';
        b.textBaseline = vertical ? 'middle' : 'top';
        if (vertical) b.fillText(String(o + FIRST_OCTAVE), viewWidth - KB_KEY_H - KB_LABEL_H + 2, t0 + keyWidth / 2);
        else b.fillText(String(o + FIRST_OCTAVE), t0 + keyWidth / 2, viewHeight - KB_KEY_H - KB_LABEL_H + 2);
        b.textAlign = 'left';
        b.textBaseline = 'top';

        // Линии раздела белых клавиш — через ЦЕНТР чёрной колонки (на пианино граница до/ре проходит посередине до-диеза),
        // от конца таблетки до края «сейчас». Между E–F (без чёрной между ними) — линия во всю длину клавиши.
        b.strokeStyle = 'rgba(23, 26, 33, 0.45)';
        b.lineWidth = 1;
        b.beginPath();
        for (let s = 1; s < SEMITONES.length; s++) {
            const col = o * SEMITONES.length + s;
            const afterBlack = IS_BLACK[(col - 1) % SEMITONES.length];
            if (!afterBlack && !(s === 5)) continue; // s === 5 — граница E|F
            const t = Math.round(afterBlack ? colX(col - 1) + colW(col - 1) / 2 : colX(col)) + 0.5;
            const a = afterBlack ? blackLen : 0;
            if (vertical) { b.moveTo(viewWidth - KB_KEY_H + a, t); b.lineTo(viewWidth, t); }
            else { b.moveTo(t, viewHeight - KB_KEY_H + a); b.lineTo(t, viewHeight); }
        }
        b.stroke();

        // Чёрные таблетки: лёгкая тень вниз/вправо, чтобы читались объёмными
        b.fillStyle = '#171a21';
        b.shadowColor = 'rgba(0, 0, 0, 0.45)';
        b.shadowBlur = 4;
        b.shadowOffsetY = vertical ? 0 : 2;
        b.shadowOffsetX = vertical ? 2 : 0;
        for (let s = 1; s < SEMITONES.length; s++) {
            if (!IS_BLACK[s]) continue;
            kbRect(b, 0, COL_X[o * SEMITONES.length + s], blackLen, blackSize, pill);
            b.fill();
        }
        b.shadowColor = 'transparent';
        b.shadowBlur = 0;
        b.shadowOffsetX = 0;
        b.shadowOffsetY = 0;
    }

    // Клавиши вне диапазона физической клавиатуры пользователя — приглушены: на них нечего нажимать.
    // Граница проходит по линии раздела белых клавиш (центр чёрной колонки), как и линии выше.
    const edgeOf = (col: number): number => col < TOTAL_KEYS && IS_BLACK[col % SEMITONES.length] ? colX(col) + colW(col) / 2 : colX(col);
    const from = Math.max(0, keyRange.low - ROLL_MIN_MIDI), to = Math.min(TOTAL_KEYS, keyRange.high - ROLL_MIN_MIDI + 1);
    b.fillStyle = 'rgba(7, 8, 12, 0.72)';
    if (from > 0) { kbRect(b, 0, colX(0), KB_KEY_H, edgeOf(from) - colX(0), 0); b.fill(); }
    if (to < TOTAL_KEYS) { kbRect(b, 0, edgeOf(to), KB_KEY_H, COL_X[TOTAL_KEYS] - edgeOf(to), 0); b.fill(); }
}

// Зажатая нота подсвечивает свою клавишу цветом ноты; ctx, а не фон — гаснет при отпускании.
function drawHeldKey(ctx: CanvasRenderingContext2D, col: number, color: string): void {
    const s = col % SEMITONES.length;
    const black = IS_BLACK[s];
    const blackSize = kbBlackSize();
    ctx.fillStyle = color;
    ctx.globalAlpha = black ? 0.9 : 0.55;
    if (black) {
        kbRect(ctx, 0, colX(col), KB_KEY_H * KB_BLACK_RATIO, blackSize, kbPillRadii(blackSize / 2));
    } else {
        const first = s === 0;
        const last = s === SEMITONES.length - 1;
        const left = colX(col);
        const right = colX(col + 1) - (last ? KB_OCT_GAP : 0);
        const blackLen = KB_KEY_H * KB_BLACK_RATIO;
        kbRect(ctx, 0, left + 0.5, blackLen, Math.max(1, right - left - 1), kbWhiteRadii(first, last));
        ctx.fill();

        // За концами чёрных клавиш белые расширяются до линий раздела.
        const lowerLeft = left - (IS_BLACK[s - 1] ? colW(col - 1) / 2 : 0);
        const lowerRight = right + (IS_BLACK[s + 1] ? colW(col + 1) / 2 : 0);
        const radii = rollConfig.direction === 'left'
            ? [0, first ? KB_RADIUS : 0, last ? KB_RADIUS : 0, 0]
            : [0, 0, last ? KB_RADIUS : 0, first ? KB_RADIUS : 0];
        kbRect(ctx, blackLen, lowerLeft + 0.5, KB_KEY_H - blackLen, Math.max(1, lowerRight - lowerLeft - 1), radii);
    }
    ctx.fill();
    ctx.globalAlpha = 1;
}

function resizeCanvas(): void {
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    // Ширина рулона = окно минус фактические ширины сайдбаров (их можно тянуть);
    // пока колонки не созданы или скрыты (узкий экран) — не учитываем
    const shown = (sel: string): number => { const c = document.querySelector(sel); return c && getComputedStyle(c).display !== 'none' ? c.getBoundingClientRect().width : 0; };
    // На узком экране (≤900px) правая колонка — нижняя шторка и ширину рулона не съедает
    const PANEL_W = (embedded || window.innerWidth > 900 ? shown('.ui-col-right') : 0) + (window.innerWidth > 520 ? 20 : 0);
    const LEFT_W = shown('.ui-col-left') + (window.innerWidth > 900 ? 20 : 0);
    canvas.style.left = LEFT_W + 'px';
    viewWidth = Math.max(200, window.innerWidth - PANEL_W - LEFT_W);
    viewHeight = window.innerHeight;
    canvas.style.width = viewWidth + 'px';
    canvas.width = Math.round(viewWidth * dpr);
    canvas.height = Math.round(viewHeight * dpr);
    // setTransform, а не scale: scale накапливался при каждом ресайзе
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textBaseline = 'top';
    // Ось нот: при 'up' — 96 колонок по ширине, при 'right' — 96 дорожек по высоте.
    // Октава = 7 белых + 5 чёрных (KB_BLACK_W_RATIO от белой) = 10 «белых» единиц — отсюда ширина белой колонки.
    const span = rollConfig.direction === 'left' ? viewHeight : viewWidth;
    keyWidth = span / (OCTAVES * (7 + 5 * KB_BLACK_W_RATIO));
    let x = 0;
    for (let i = 0; i < TOTAL_KEYS; i++) {
        COL_X[i] = x;
        COL_W[i] = keyWidth * (IS_BLACK[i % SEMITONES.length] ? KB_BLACK_W_RATIO : 1);
        x += COL_W[i];
    }
    COL_X[TOTAL_KEYS] = x;
    labelFont = `${Math.max(9, Math.min(13, keyWidth * 0.45)).toFixed(1)}px monospace`;
    background = buildBackground(dpr);
    idle = false;
}

// Подсказка новичку над клавиатурой: показывается до первой ноты или удара по пэду и больше не возвращается
let hintEl: HTMLElement | null = null;
let hintDone = false;
function showHint(on: boolean): void {
    on = on && !hintDone;
    if (!hintEl && on) {
        const style = document.createElement('style');
        style.textContent = `.roll-hint{position:fixed;left:50%;transform:translateX(-50%);z-index:900;padding:10px 16px;border-radius:12px;
  background:rgba(23,25,32,.88);border:1px solid var(--line-strong);color:var(--text);font:500 13px/1.6 -apple-system,Arial,sans-serif;
  text-align:center;pointer-events:none;white-space:nowrap;max-width:calc(100vw - 24px);overflow:hidden;text-overflow:ellipsis}
  .roll-hint[hidden]{display:none}.roll-hint b{font-weight:600;color:var(--muted);letter-spacing:.06em;text-transform:uppercase;font-size:11px;margin-right:6px}
  .roll-hint kbd{font:600 11px ui-monospace,Menlo,monospace;color:var(--text);background:var(--bg-control);border:1px solid var(--line-strong);border-radius:4px;padding:1px 4px;margin:0 1px}`;
        document.head.append(style);
        hintEl = document.createElement('div');
        hintEl.className = 'roll-hint';
        hintEl.setAttribute('aria-live', 'polite');
        hintEl.innerHTML = '<div><b>Ноты</b><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd><kbd>F</kbd><kbd>G</kbd><kbd>H</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> · чёрные <kbd>W</kbd><kbd>E</kbd><kbd>T</kbd><kbd>Y</kbd><kbd>U</kbd><kbd>O</kbd><kbd>P</kbd></div>'
            + '<div><b>Барабаны</b><kbd>Z</kbd><kbd>X</kbd><kbd>C</kbd><kbd>V</kbd><kbd>B</kbd><kbd>N</kbd><kbd>M</kbd><kbd>,</kbd><kbd>.</kbd></div>';
        document.body.append(hintEl);
    }
    if (!hintEl) return;
    hintEl.style.bottom = (kbHeight() + 16) + 'px';
    hintEl.hidden = !on;
}

function renderHistory(now: number): void {
    // Первая нота или удар по пэду — подсказка о клавишах уходит навсегда (в любом направлении рулона)
    if (history.length || padLaneActive() || practiceActive()) hintDone = true;
    showHint(true);
    if (rollConfig.direction === 'left') { renderHistoryLeft(now); return; }
    pruneHistory(now, viewHeight);
    if (loop.state !== 'idle') padLaneVisible = true;
    const laneActive = padLaneActive();
    const practising = !!practice.song;
    if (!practising) practiceT = null; // следующий старт — с чистого листа
    if (!history.length && !laneActive && !practising) {
        if (idle) return;
        idle = true;
    }

    // Чистая заливка вместо полупрозрачной: никаких призраков текста и краёв
    ctx.drawImage(background!, 0, 0, viewWidth, viewHeight);
    drawPadLane(now);
    if (practising) drawPractice(ctx, now);
    // Подсветка зажатых клавиш на клавиатуре внизу — цветом ноты
    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        if (isHeld(item)) drawHeldKey(ctx, item.col, item.body);
    }
    if (practising) return;
    ctx.font = labelFont;

    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        if (item.heldOnly) continue;
        const held = isHeld(item);
        const keyboardEdge = viewHeight - kbHeight();
        const bottom = keyboardEdge - Math.max(0, now - (held ? now : item.endTime)) * PIXELS_PER_MS;
        const top = keyboardEdge - (now - item.startTime) * PIXELS_PER_MS;
        // Нота целиком за пределами экрана
        if (bottom < 0 || top > viewHeight) continue;

        const y = Math.max(0, top);
        const h = bottom - y;
        if (h <= 0) continue;
        const x = colX(item.col);
        const cw = colW(item.col);
        const w = cw - Math.min(4, cw * 0.2); // зазор между колонками
        const bx = x + (cw - w) / 2;
        const radius = Math.min(3, w / 2);

        // Затухание у верхнего края
        ctx.globalAlpha = Math.min(1, bottom / FADE_PX);

        // Мягкое свечение: широкий полупрозрачный прямоугольник под телом
        ctx.fillStyle = item.glow;
        ctx.fillRect(x - 2, y, cw + 4, h);

        // Тело ноты
        ctx.fillStyle = item.body;
        ctx.beginPath();
        ctx.roundRect(bx, y, w, h, radius);
        ctx.fill();

        // Голова — точка текущего нажатия, пока нота держится
        if (held) {
            ctx.fillStyle = item.head;
            ctx.beginPath();
            const markerHeight = Math.min(4, h);
            ctx.roundRect(bx, bottom - markerHeight, w, markerHeight, 2);
            ctx.fill();
        }

        if (w >= LABEL_MIN_WIDTH && h > 20) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
            ctx.fillText(item.note, bx + 3, bottom - 18);
        }
    }
    ctx.globalAlpha = 1;
}

// Режим «справа налево»: время идёт по горизонтали, ноты — горизонтальные полосы в своей дорожке.
// Новая нота появляется у правого края и уезжает влево, тая у левого края.
function renderHistoryLeft(now: number): void {
    pruneHistory(now, viewHeight);
    ctx.drawImage(background!, 0, 0, viewWidth, viewHeight);
    drawPadLane(now);
    if (!practice.song) practiceT = null; else drawPractice(ctx, now);
    // Подсветка зажатых клавиш на клавиатуре справа — цветом ноты
    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        if (isHeld(item)) drawHeldKey(ctx, item.col, item.body);
    }
    if (practice.song) return;
    ctx.font = labelFont;

    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        if (item.heldOnly) continue;
        const held = isHeld(item);
        const keyboardEdge = viewWidth - kbWidth();
        const edge = keyboardEdge - Math.max(0, now - (held ? now : item.endTime)) * PIXELS_PER_MS;
        const tail = keyboardEdge - (now - item.startTime) * PIXELS_PER_MS;
        if (edge < 0 || tail > viewWidth) continue;

        const l = Math.max(0, tail);
        const w = edge - l;
        if (w <= 0) continue;
        const y = colX(item.col);
        const cw = colW(item.col);
        const h = cw - Math.min(4, cw * 0.2);
        const by = y + (cw - h) / 2;
        const radius = Math.min(3, h / 2);

        // Затухание у левого края
        ctx.globalAlpha = Math.min(1, edge / FADE_PX);

        ctx.fillStyle = item.glow;
        ctx.fillRect(l, y - 2, w, cw + 4);

        ctx.fillStyle = item.body;
        ctx.beginPath();
        ctx.roundRect(l, by, w, h, radius);
        ctx.fill();

        // Голова — у правого конца полосы, пока нота держится
        if (held) {
            ctx.fillStyle = item.head;
            ctx.beginPath();
            const markerWidth = Math.min(4, w);
            ctx.roundRect(edge - markerWidth, by, markerWidth, h, 2);
            ctx.fill();
        }

        if (h >= 11 && w >= LABEL_MIN_WIDTH) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
            ctx.fillText(item.note, l + 4, by + (h - 11) / 2);
        }
    }
    ctx.globalAlpha = 1;
}

function frame(): void {
    renderHistory(performance.now());
    requestAnimationFrame(frame);
}

// Центр рулона в координатах окна (между сайдбарами) — по нему центрируется топ-бар, как и пэды
export const rollCenterX = (): number => canvas.offsetLeft + viewWidth / 2;

window.addEventListener('resize', resizeCanvas);
resizeCanvas();
requestAnimationFrame(frame);

// Демо без MIDI-клавиатуры: `npm run dev` и открыть /?demo
if (import.meta.env.DEV && location.search.includes('demo')) {
  const t0 = performance.now();
  const demo: [string, number, number, number][] = [['C4', 0.9, 300, 0], ['E4', 0.6, 250, 120], ['G4', 0.4, 400, 240], ['Bb4', 0.8, 200, 380], ['C5', 1.0, 500, 500]];
  demo.forEach(([note, velocity, duration, offset]) => {
    const update = pushHistory({ note, velocity, startTime: t0 + offset, endTime: t0 + offset + HELD_DURATION, duration: HELD_DURATION });
    setTimeout(() => update({ duration, endTime: t0 + offset + duration }), offset + duration);
  });
  // По клику (он же включает звук): записываем демо-бит и отпускаем лупом
  window.addEventListener('pointerdown', () => {
    // Аудиоконтекст оживает асинхронно после клика — даём ему время
    setTimeout(() => import('./loop').then(({ loopToggle, loopHit }) => {
      loopToggle();
      const beat = 500; // мс, 120 BPM
      [[0, 0], [2, 0.5], [1, 1], [2, 1.5], [0, 2], [2, 2.5], [0, 2.75], [1, 3], [2, 3.25], [2, 3.75]].forEach(([pad, b]) =>
        setTimeout(() => loopHit(pad, 0.8), b * beat));
      setTimeout(() => loopToggle(), 4 * beat + 30);
    }), 400);
  }, { once: true });
}
