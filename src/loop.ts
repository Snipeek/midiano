// Лупер пэдов: записываем удары, стоп → бит крутится по кругу.
// Планировщик свой (lookahead по context.currentTime), чтобы не конфликтовать с Transport метронома.
import { context, Draw } from 'tone';
import { playDrum, drumsAllOff } from './drums';
import { hitPad } from './planes';

export const loopConfig = { bpm: 90, quantize: true, trimEnd: true, volume: 0 };
// Настройки лупера (громкость, квантование, обрезка) запоминаются между сессиями
const CFG_KEY = 'midiano-loop-config';
try {
    const v = JSON.parse(localStorage.getItem(CFG_KEY) || 'null');
    if (v && typeof v === 'object') {
        if (Number.isFinite(v.volume) && v.volume >= -24 && v.volume <= 24) loopConfig.volume = v.volume;
        if (typeof v.quantize === 'boolean') loopConfig.quantize = v.quantize;
        if (typeof v.trimEnd === 'boolean') loopConfig.trimEnd = v.trimEnd;
    }
} catch { /* повреждённое значение — defaults */ }
export const saveLoopConfig = () => { try { localStorage.setItem(CFG_KEY, JSON.stringify({ volume: loopConfig.volume, quantize: loopConfig.quantize, trimEnd: loopConfig.trimEnd })); } catch { /* приватный режим */ } };

const LOOKAHEAD = 0.2; // с — на сколько вперёд планируем удары
const TICK = 50; // мс

export const loop = {
  state: 'idle', // 'idle' | 'rec' | 'play'
  hits: [],      // { pad, offset (с от начала лупа), velocity }
  length: 0,     // с
  bpm: 90,       // темм, при котором записаны/пересчитаны hits и length
  playStart: 0,  // context.currentTime начала текущего прохода
};

let recStart = 0;      // performance.now() первого удара (или начала прохода при овердабе)
let timer = null;
const listeners = new Set();
const notify = () => listeners.forEach(fn => fn());

const barSeconds = (bpm) => (60 / bpm) * 4;

// Текущая фаза лупа для визуала: 0..1 и идет ли воспроизведение (включая овердаб поверх играющего лупа)
export function loopPhase() {
  if (!timer || !loop.length) return null;
  const t = context.currentTime - loop.playStart;
  if (t < 0) return { progress: 0, active: false };
  return { progress: (t % loop.length) / loop.length, active: true };
}

export function onLoopChange(fn) { listeners.add(fn); }

// Один проход лупа; fromOffset — с какого места лупа начинаем (после смены темпа продолжаем с той же фазы)
function schedulePass(startAt, fromOffset = 0) {
  loop.playStart = startAt - fromOffset;
  for (const h of loop.hits) {
    if (h.offset < fromOffset - 1e-6) continue;
    const t = startAt + h.offset - fromOffset;
    playDrum(h.pad, h.velocity, t, loopConfig.volume);
    // Draw срабатывает на Draw.anticipation (в Tone 15 — 0.008 с) раньше времени t: картинка чуть
    // вспыхивала до звука. Сдвигаем на anticipation, чтобы визуал ложился на время удара (±1 кадр).
    Draw.schedule(() => hitPad(h.pad, h.velocity), t + (Draw.anticipation || 0));
  }
}

function startPlayback(fromProgress = 0, keepState = false) {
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

function stopTimer() { if (timer) clearInterval(timer); timer = null; }

// Кнопка «Луп»: idle → запись; запись → стоп и воспроизведение; воспроизведение → стоп
export function loopToggle() {
  if (loop.state === 'idle' || loop.state === 'play') {
    if (context.state !== 'running') {
      console.warn('Луп: сначала кликните по странице, чтобы включить звук');
      return;
    }
    // Если луп уже играл — это овердаб: новые удары лягут поверх по фазе
    recStart = loop.state === 'play' ? performance.now() - loopPhase().progress * loop.length * 1000 : 0;
    if (loop.state === 'idle') { loop.hits = []; loop.length = 0; }    loop.state = 'rec';
  } else if (loop.state === 'rec') {
    finishRecording();
  }
  notify();
}

export function loopClear() {
  stopTimer();
  drumsAllOff();
  loop.state = 'idle';
  loop.hits = [];
  loop.length = 0;
  notify();
}

// Выбрать сохранённый луп в «Дорожках»: загрузить в лупер без запуска
export function loopSelect(snap) {
  stopTimer();
  drumsAllOff();
  loop.hits = (snap.hits || []).map(h => ({ ...h }));
  loop.length = snap.length || 0;
  loop.bpm = snap.bpm || loopConfig.bpm;
  loop.state = 'idle';
  notify();
}

// Запустить выбранный луп (если он не пуст и звук включён)
export function loopPlay() {
  if (!loop.hits.length) return;
  if (context.state !== 'running') { console.warn('Луп: сначала кликните по странице, чтобы включить звук'); return; }
  startPlayback();
  notify();
}

// Остановить, сохранив содержимое лупа: запись → как «Стоп» (финиш и пуск), воспроизведение → пауза
export function loopStop() {
  if (loop.state === 'rec') { finishRecording(); return; }
  if (loop.state !== 'play') return;
  stopTimer();
  drumsAllOff();
  loop.state = 'idle';
  notify();
}

// Удар по пэду во время записи
export function loopHit(pad, velocity) {
  if (loop.state !== 'rec') return;
  const now = performance.now();
  if (!recStart) recStart = now; // первый удар открывает запись — луп начинается с него
  let offset = (now - recStart) / 1000;
  if (loop.length) offset = offset % loop.length; // овердаб в существующий луп
  loop.hits.push({ pad, offset, velocity });
}

function finishRecording() {
  if (!loop.hits.length) { loop.state = 'idle'; notify(); return; }
  const raw = (performance.now() - recStart) / 1000;
  // Темм сетки: новый луп — по интервалам между ударами (и ползунок темпа показывает его);
  // овердаб — по темму существующего лупа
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
    const end = loopConfig.trimEnd ? last + 60 / bpm : raw;
    loop.length = Math.max(bar, Math.ceil((end + 0.02) / bar) * bar);
    for (const h of loop.hits) if (h.offset >= loop.length) h.offset -= loop.length;
  } else if (!loop.length) {
    loop.length = raw + 0.1;
  }
  loop.hits.sort((a, b) => a.offset - b.offset);
  if (fresh) { loop.bpm = bpm; loopConfig.bpm = bpm; }
  startPlayback();
  notify();
}

// Единый темм (как Tempo в Logic): луп пересчитывается под него — удары сдвигаются, длина меняется,
// и если луп играл — продолжает с той же фазы уже в новом темпе
export function setLoopBpm(bpm) {
  bpm = Math.round(Math.min(500, Math.max(40, bpm)));
  const old = loopConfig.bpm;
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

// Снимок текущего лупа (для сохранения в «Дорожки») и загрузка сохранённого в лупер
export function loopSnapshot() {
  return { hits: loop.hits.map(h => ({ ...h })), length: loop.length, bpm: loop.bpm };
}
export function loopLoad(snap) {
  stopTimer(); drumsAllOff();
  loop.hits = snap.hits.map(h => ({ ...h }));
  loop.length = snap.length; loop.bpm = snap.bpm;
  loopConfig.bpm = snap.bpm;
  startPlayback(0, true);
  notify();
}

// BPM по интервалам между ударами текущей записи: медиана, приведённая в диапазон 60–200
function recordingBpm() {
  if (loop.hits.length < 3) return 0;
  const offsets = loop.hits.map(h => h.offset).sort((a, b) => a - b);
  const intervals = [];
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
