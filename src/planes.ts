// Клавиатурный рулон: каждая нажатая нота — вертикальная полоса в своей колонке, уезжающая вверх.
// Внизу — дорожка пэдов: 8 клеток, вспышка при ударе, полоса лупа с отметками ударов.
import { loop, loopPhase } from './loop';

const history = [];
window.historyhistory = history;

// Маркер «нота ещё держится»: noteoff ещё не приходил, duration = HELD_DURATION
const HELD_DURATION = 1000000;
const isHeld = (item) => item.duration >= HELD_DURATION;

// Направление рулона: 'up' — ноты едут снизу вверх (по умолчанию), 'left' — справа налево.
// ('right' — устаревшее значение «слева направо», читаем как 'left').
export const rollConfig = { direction: ['right', 'left'].includes(localStorage.getItem('midiano-roll-dir')) ? 'left' : 'up' };
export const setRollDirection = (dir) => {
    rollConfig.direction = dir === 'left' ? 'left' : 'up';
    localStorage.setItem('midiano-roll-dir', rollConfig.direction);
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
// Оба написания (A# и Bb) должны указывать в одну колонку — иначе чёрные клавиши улетали в колонку 0.
// getEnharmonicNote для двухсимвольных имён возвращает их как есть, поэтому пары задаём явно.
const ENHARMONIC = { 'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb' };
const COL_INDEX = {};
SEMITONES.forEach((s, i) => { COL_INDEX[s] = i; COL_INDEX[ENHARMONIC[s]] = i; });
const OCTAVES = 8; // От C1 до C8
const TOTAL_KEYS = SEMITONES.length * OCTAVES;

export const pushHistory = (item = { note: '', duration: 0, startTime: 0, endTime: 0, velocity: 0 }) => {
    const name = item.note.replace(/\d+$/, '');
    const octave = parseInt(item.note.slice(-1), 10) || 1;
    const idx = COL_INDEX[name];
    const col = idx === undefined ? 0 : idx + (octave - 1) * SEMITONES.length;
    const hue = (col % SEMITONES.length) * 30;
    // Тяжесть нажатия → насыщенность; светлота фиксирована, чтобы оттенок ноты читался даже на forte
    const v = Math.min(1, Math.max(0, item.velocity || 0));
    const sat = 45 + v * 45;
    Object.assign(item, {
        col,
        hue,
        body: `hsla(${hue}, ${sat}%, 58%, 0.95)`,
        glow: `hsla(${hue}, ${sat}%, 60%, 0.22)`,
        head: `hsla(${hue}, 100%, 84%, 1)`,
    });
    history.push(item);

    return (updates) => {
        Object.assign(item, updates)
    }
}

// Ноты, ушедшие за верх экрана, больше не видны — удаляем их из истории.
// Удерживаемая нота ещё рисуется (endTime не установлен) — её не трогаем.
function pruneHistory(now, viewHeight) {
    // Длина оси времени зависит от направления рулона
    const visibleMs = (rollConfig.direction === 'up' ? viewHeight : viewWidth) / PIXELS_PER_MS;
    let w = 0;
    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        if (isHeld(item) || now - item.startTime < visibleMs) history[w++] = item;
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
canvas.style.zIndex = -1;
canvas.style.backgroundColor = '#07080c';

const ctx = canvas.getContext('2d');

// DEV: показываем ошибку в заголовке вкладки — консоль из встроенного браузера не видна
if (import.meta.env.DEV) {
    window.addEventListener('error', (e) => { document.title = 'ERR: ' + e.message; });
    window.addEventListener('unhandledrejection', (e) => { document.title = 'ERR: ' + ((e.reason && e.reason.message) || e.reason); });
}

let viewWidth = 0;
let viewHeight = 0;
let keyWidth = 0; // Размер колонки ноты (ширина при 'up', высота при 'right'): все TOTAL_KEYS влезают в экран
let labelFont = '12px monospace';
let background = null; // Статичный слой: колонки чёрных клавиш и границы октав
let idle = true; // Экран чист — пока не появится нота, рисовать нечего

// Дорожка пэдов: 8 клеток внизу, каждая вспыхивает на PAD_FLASH_MS при ударе.
// Над клетками — полоса лупа: отметки записанных ударов и бегущая голова воспроизведения.
export const PAD_COUNT = 8;
const PAD_FLASH_MS = 250;
const LOOP_BAR_H = 8;
const padFlash = new Array(PAD_COUNT).fill(null);
let padLaneVisible = false;

export const hitPad = (idx, velocity = 1) => {
    padFlash[idx] = { time: performance.now(), velocity: Math.min(1, Math.max(0.1, velocity)) };
    padLaneVisible = true;
    idle = false;
};

const padLaneActive = () =>
    (padLaneVisible && padFlash.some(f => f && performance.now() - f.time < PAD_FLASH_MS)) || loop.state === 'play';

function drawPadLane(now) {
    if (!padLaneVisible && loop.state === 'idle') return;
    const gap = 6;
    const cell = Math.min(64, (viewWidth - 300) / PAD_COUNT) - gap;
    const laneW = PAD_COUNT * (cell + gap) - gap;
    // По центру рулона (между сайдбарами) и не вылезать за правый край
    const x0 = Math.min((viewWidth - laneW) / 2, Math.max(0, viewWidth - laneW));
    const y = viewHeight - cell - 16;
    const barY = y - LOOP_BAR_H - 8;

    // Полоса лупа: показываем, когда идёт запись или есть луп
    if (loop.state !== 'idle' && (loop.length || loop.state === 'rec')) {
        const len = loop.length || (60 / 90) * 4; // пока длина не известна — один такт
        ctx.fillStyle = loop.state === 'rec' ? 'rgba(255, 80, 80, 0.25)' : 'rgba(90, 220, 130, 0.25)';
        ctx.beginPath();
        ctx.roundRect(x0, barY, laneW, LOOP_BAR_H, 4);
        ctx.fill();
        // Отметки ударов: x = позиция в лупе, цвет = пэд
        for (const h of loop.hits) {
            const x = x0 + (h.offset / len) * laneW;
            ctx.fillStyle = `hsla(${h.pad * 45}, 70%, 65%, 0.9)`;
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
            ctx.fillStyle = `hsla(${i * 45}, 70%, 65%, ${(k * (0.35 + 0.65 * f.velocity)).toFixed(3)})`;
            ctx.fill();
        }
        if (cell >= 40) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
            ctx.font = `${Math.round(cell * 0.22)}px monospace`;
            ctx.textBaseline = 'bottom';
            ctx.fillText(PAD_LABELS[i], x + 5, y + cell - 5);
            ctx.textBaseline = 'top';
        }
    }
}
const PAD_LABELS = ['kick', 'snare', 'hat', 'clap', 'tom1', 'tom2', 'hat+', 'crash'];

// Колонки и разметка не меняются между кадрами — рисуем их один раз в offscreen-canvas
function buildBackground(dpr) {
    const bg = document.createElement('canvas');
    bg.width = canvas.width;
    bg.height = canvas.height;
    const b = bg.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.fillStyle = '#07080c';
    b.fillRect(0, 0, viewWidth, viewHeight);

    // При 'up' полосы вертикальные (ось времени — высота), при 'right' — горизонтальные (ось — ширина)
    const horizontal = rollConfig.direction === 'left';
    const span = horizontal ? viewWidth : viewHeight;

    for (let i = 0; i < TOTAL_KEYS; i++) {
        const p = Math.round(i * keyWidth);
        if (IS_BLACK[i % SEMITONES.length]) {
            b.fillStyle = 'rgba(255, 255, 255, 0.03)';
            if (horizontal) b.fillRect(0, p, span, Math.ceil(keyWidth)); else b.fillRect(p, 0, Math.ceil(keyWidth), span);
        }
        if (i % SEMITONES.length === 0) {
            b.fillStyle = 'rgba(255, 255, 255, 0.10)';
            if (horizontal) b.fillRect(0, p, span, 1); else b.fillRect(p, 0, 1, span);
        }
    }
    return bg;
}

function resizeCanvas() {
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    // Ширина рулона = окно минус фактические ширины сайдбаров (их можно тянуть);
    // пока колонки не созданы или скрыты (узкий экран) — не учитываем
    const shown = (sel) => { const c = document.querySelector(sel); return c && getComputedStyle(c).display !== 'none' ? c.offsetWidth : 0; };
    const PANEL_W = shown('.ui-col-right') + (window.innerWidth > 520 ? 20 : 0);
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
    // Ось нот: при 'up' — 96 колонок по ширине, при 'right' — 96 дорожек по высоте
    keyWidth = (rollConfig.direction === 'left' ? viewHeight : viewWidth) / TOTAL_KEYS;
    labelFont = `${Math.max(9, Math.min(13, keyWidth * 0.45)).toFixed(1)}px monospace`;
    background = buildBackground(dpr);
    idle = false;
}

function renderHistory(now) {
    if (rollConfig.direction === 'left') { renderHistoryLeft(now); return; }
    pruneHistory(now, viewHeight);
    if (loop.state !== 'idle') padLaneVisible = true;
    const laneActive = padLaneActive();
    if (!history.length && !laneActive) {
        if (idle) return;
        idle = true;
    }

    // Чистая заливка вместо полупрозрачной: никаких призраков текста и краёв
    ctx.drawImage(background, 0, 0, viewWidth, viewHeight);
    drawPadLane(now);
    ctx.font = labelFont;

    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        const bottom = viewHeight - (now - item.startTime) * PIXELS_PER_MS;
        const top = bottom - item.duration * PIXELS_PER_MS;
        // Нота целиком за пределами экрана
        if (bottom < 0 || top > viewHeight) continue;

        const y = Math.max(0, top);
        const h = bottom - y;
        const x = item.col * keyWidth;
        const w = keyWidth - Math.min(4, keyWidth * 0.2); // зазор между колонками
        const bx = x + (keyWidth - w) / 2;
        const radius = Math.min(3, w / 2);

        // Затухание у верхнего края
        ctx.globalAlpha = Math.min(1, bottom / FADE_PX);

        // Мягкое свечение: широкий полупрозрачный прямоугольник под телом
        ctx.fillStyle = item.glow;
        ctx.fillRect(x - 2, y, keyWidth + 4, h);

        // Тело ноты
        ctx.fillStyle = item.body;
        ctx.beginPath();
        ctx.roundRect(bx, y, w, h, radius);
        ctx.fill();

        // Голова — точка текущего нажатия, пока нота держится
        if (isHeld(item)) {
            ctx.fillStyle = item.head;
            ctx.beginPath();
            ctx.roundRect(bx, bottom - 4, w, 4, 2);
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
function renderHistoryLeft(now) {
    pruneHistory(now, viewHeight);
    ctx.drawImage(background, 0, 0, viewWidth, viewHeight);
    drawPadLane(now);
    ctx.font = labelFont;

    for (let i = 0; i < history.length; i++) {
        const item = history[i];
        const edge = viewWidth - (now - item.startTime) * PIXELS_PER_MS; // «сейчас» для этой ноты
        const tail = edge - item.duration * PIXELS_PER_MS;
        if (edge < 0 || tail > viewWidth) continue;

        const l = Math.max(0, tail);
        const w = edge - l;
        if (w <= 0) continue;
        const y = item.col * keyWidth;
        const h = keyWidth - Math.min(4, keyWidth * 0.2);
        const by = y + (keyWidth - h) / 2;
        const radius = Math.min(3, h / 2);

        // Затухание у левого края
        ctx.globalAlpha = Math.min(1, edge / FADE_PX);

        ctx.fillStyle = item.glow;
        ctx.fillRect(l, y - 2, w, keyWidth + 4);

        ctx.fillStyle = item.body;
        ctx.beginPath();
        ctx.roundRect(l, by, w, h, radius);
        ctx.fill();

        // Голова — у правого конца полосы, пока нота держится
        if (isHeld(item)) {
            ctx.fillStyle = item.head;
            ctx.beginPath();
            ctx.roundRect(edge - 4, by, 4, h, 2);
            ctx.fill();
        }

        if (h >= 11 && w >= LABEL_MIN_WIDTH) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
            ctx.fillText(item.note, l + 4, by + (h - 11) / 2);
        }
    }
    ctx.globalAlpha = 1;
}

function frame() {
    renderHistory(performance.now());
    requestAnimationFrame(frame);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();
requestAnimationFrame(frame);

// Демо без MIDI-клавиатуры: `npm run dev` и открыть /?demo
if (import.meta.env.DEV && location.search.includes('demo')) {
  const t0 = performance.now();
  const demo = [['C4', 0.9, 300, 0], ['E4', 0.6, 250, 120], ['G4', 0.4, 400, 240], ['Bb4', 0.8, 200, 380], ['C5', 1.0, 500, 500]];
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
