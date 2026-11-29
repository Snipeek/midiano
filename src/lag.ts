import { context } from 'tone';

export type LagEntry = {
  note: string; at: string; handlerDelay: number; triggerMs: number; outputMs: number; total: number;
  contextState: string; sampleRate: number;
};
type LagKey = 'handlerDelay' | 'triggerMs' | 'outputMs' | 'total';

// Лог задержек «нажатие → звук» на каждую ноту.
// Хранится в window.lagLog (последние 500), сводка — window.lagStats().
export const lagLog: LagEntry[] = [];
// Отладочные глобалы для консоли браузера (window.lagLog, window.lagStats())
declare global { interface Window { lagLog: LagEntry[]; lagStats: typeof lagStats } }
window.lagLog = lagLog;
const MAX_ENTRIES = 500;

const ms = (seconds: number): number => Math.round(seconds * 1000 * 10) / 10;
const r1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * Считает задержку для одного noteon.
 * @param e      WebMidi NoteMessageEvent
 * @param trigger функция, вызывающая piano.triggerAttack
 */
export function logLag(noteKey: string, e: { timestamp?: number } | null, trigger: () => void): LagEntry {
  const handlerStart = performance.now();

  // 1) От момента события MIDI до входа в обработчик (очередь главного потока,
  //    драйвер/браузер). e.timestamp — DOMHighResTimeStamp от performance.now().
  const handlerDelay = Math.max(0, handlerStart - ((e && e.timestamp) || handlerStart));

  const t0 = performance.now();
  trigger();
  const triggerMs = performance.now() - t0; // 2) синхронная часть triggerAttack

  // 3) Оценка выходной задержки аудиографа: буфер вывода + outputLatency браузера.
    //    Базовые свойства живут на AudioContext (rawContext), а не на обёртке Tone.
    const raw = (context.rawContext || context) as AudioContext;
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
export function lagStats(): { count: number } & Record<LagKey, { p50: number | null; p95: number | null; max: number }> {
  const q = (arr: number[], p: number): number | null => {
    const s = [...arr].sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
  };
  const col = (key: LagKey): number[] => lagLog.map((e) => e[key]);
  const stats = {} as Record<LagKey, { p50: number | null; p95: number | null; max: number }>;
  for (const key of ['handlerDelay', 'triggerMs', 'outputMs', 'total'] as LagKey[]) {
    stats[key] = { p50: q(col(key), 0.5), p95: q(col(key), 0.95), max: Math.max(0, ...col(key)) };
  }
  const result = { ...stats, count: lagLog.length };
  console.table(Object.fromEntries(Object.entries(result).filter(([k]) => k !== 'count')));
  return result;
}
window.lagStats = lagStats;
