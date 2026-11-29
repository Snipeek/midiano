import { context } from 'tone';

// Лог задержек «нажатие → звук» на каждую ноту.
// Хранится в window.lagLog (последние 500), сводка — window.lagStats().
export const lagLog = [];
window.lagLog = lagLog;
const MAX_ENTRIES = 500;

const ms = (seconds) => Math.round(seconds * 1000 * 10) / 10;
const r1 = (value) => Math.round(value * 10) / 10;

/**
 * Считает задержку для одного noteon.
 * @param e      WebMidi NoteMessageEvent
 * @param trigger функция, вызывающая piano.triggerAttack
 */
export function logLag(noteKey, e, trigger) {
  const handlerStart = performance.now();

  // 1) От момента события MIDI до входа в обработчик (очередь главного потока,
  //    драйвер/браузер). e.timestamp — DOMHighResTimeStamp от performance.now().
  const handlerDelay = Math.max(0, handlerStart - ((e && e.timestamp) || handlerStart));

  const t0 = performance.now();
  trigger();
  const triggerMs = performance.now() - t0; // 2) синхронная часть triggerAttack

  // 3) Оценка выходной задержки аудиографа: буфер вывода + outputLatency браузера.
    //    Базовые свойства живут на AudioContext (rawContext), а не на обёртке Tone.
    const raw = context.rawContext || context;
    const outputMs = ms((raw.baseLatency || 0) + (raw.outputLatency || 0));
  const total = Math.round(handlerDelay + triggerMs + outputMs);

  const entry = { note: noteKey, at: new Date().toISOString(), handlerDelay: r1(handlerDelay), triggerMs: r1(triggerMs), outputMs, total, contextState: context.state, sampleRate: context.sampleRate };
  lagLog.push(entry);
  if (lagLog.length > MAX_ENTRIES) lagLog.shift();

  const out = outputMs ? `${outputMs}ms` : `н/д (${context.state})`;
  console.log(`[lag] ${noteKey}: JS ${r1(handlerDelay + triggerMs)}ms = event→handler ${r1(handlerDelay)} + trigger ${r1(triggerMs)}; аудиовыход ${out}`);
  return entry;
}

/** Сводка по накопленным замерам: медиана и 95-й перцентиль по каждому отрезку. */
export function lagStats() {
  const q = (arr, p) => {
    const s = [...arr].sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
  };
  const col = (key) => lagLog.map((e) => e[key]);
  const stats = {};
  for (const key of ['handlerDelay', 'triggerMs', 'outputMs', 'total']) {
    stats[key] = { p50: q(col(key), 0.5), p95: q(col(key), 0.95), max: Math.max(0, ...col(key)) };
  }
  stats.count = lagLog.length;
  console.table(Object.fromEntries(Object.entries(stats).filter(([k]) => k !== 'count')));
  return stats;
}
window.lagStats = lagStats;
