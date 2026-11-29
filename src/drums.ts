// Ударная установка на сэмплах: 8 пэдов контроллера → инструменты.
// Сэмлы — наборы из репозитория Tonejs/audio (CC0), лежат в public/drums[/<Набор>].
// Все наборы имеют одинаковый состав из 6 файлов, поэтому карта нот общая.
import { Sampler, Gain, context, dbToGain } from 'tone';
import { PAD_LABELS, PAD_COUNT } from './domain/pads';

// Метка набора → подпапка в public/drums ('' — корневая акустика, как раньше)
export const DRUM_KITS: Record<string, string> = {
  'Акустика': '',
  'Techno': 'Techno',
  'Kit3': 'Kit3',
  'Kit8': 'Kit8',
  'LINN': 'LINN',
  '4OP-FM': '4OP-FM',
  'Stark': 'Stark',
  'Breakbeat 8': 'breakbeat8',
  'Breakbeat 9': 'breakbeat9',
  'Breakbeat 13': 'breakbeat13',
};

const DEFAULT_KIT = 'Акустика';

export const drumsConfig = {
  volume: -4, // dB, общая шина всех барабанов
  kit: DEFAULT_KIT, // текущий набор (метка из DRUM_KITS)
  padBase: 36, // MIDI-нота первого пэда (у Arturia обычно 36 = C1; уточняется по логу в консоли)
  // Микшер: громкость каждого барабана, dB (0 = как есть, минус — тише). Действует и на живые удары, и на луп
  pad0: 0, pad1: 0, pad2: 0, pad3: 0, pad4: 0, pad5: 0, pad6: 0, pad7: 0,
};

const bus = new Gain(drumsConfig.volume);
bus.toDestination();
// В Tone у Gain нет параметра volume (в dB) — ведём громкость через gain, пересчитывая из dB.
// Плавно (20 мс): нет щелчка и надёжно применяется во время звучащих ударов
export function updateDrums(): void { bus.gain.rampTo(dbToGain(drumsConfig.volume), 0.02); }

const BASE = import.meta.env.BASE_URL + 'drums/';
const URLS = { C1: 'kick.mp3', D1: 'snare.mp3', E1: 'hihat.mp3', F1: 'tom1.mp3', G1: 'tom2.mp3', A1: 'tom3.mp3' };
// Один сэмплер: нота → сэмпл. Пэды 7–8 — те же сэмплы с другой высотой (полноценных crash/clap в наборах нет).
// Сэмплер на каждый набор, создаётся лениво при первом выборе и остаётся в кэше (повторное переключение мгновенно).
const samplers: Record<string, Sampler> = {};
const getSampler = (kit: string): Sampler => {
  const dir = DRUM_KITS[kit] ?? '';
  const s = new Sampler({ urls: URLS, baseUrl: BASE + (dir ? dir + '/' : '') });
  s.connect(bus);
  return samplers[dir] ??= s;
};
const sampler = getSampler(drumsConfig.kit);
export const drumsReady = sampler.loaded;

// Смена набора: гасим звучащие удары старого и начинаем грузить новый (удары до окончания загрузки молча пропускаются)
export function setDrumKit(kit: string): void {
  drumsAllOff();
  drumsConfig.kit = kit in DRUM_KITS ? kit : DEFAULT_KIT;
  getSampler(drumsConfig.kit);
}

// Нота сэмпла для каждого пэда; подписи — PAD_LABELS (тот же порядок)
const PAD_NOTES = [
  'C1', // kick
  'D1', // snare
  'E1', // hat
  'D3', // clap: snare на две октавы выше — короткий «клэп»
  'F1', // tom1
  'G1', // tom2
  'E2', // hat+: hihat выше и короче
  'A2', // crash: tom3 на октаву выше — длинный звонкий удар
];
export const PADS: { label: string; note: string }[] = PAD_LABELS.map((label, i) => ({ label, note: PAD_NOTES[i] }));
export { PAD_COUNT };

// Номер пэда 0..7: ноты идут подряд от padBase; всё вне диапазона — по остатку, чтобы не терять удары
// (отрицательным не бывает — для проверки диапазона сравнивайте саму ноту с padBase..padBase+PAD_COUNT)
export const padIndex = (note: number): number => {
  const i = note - drumsConfig.padBase;
  return i >= 0 && i < PAD_COUNT ? i : ((note % PAD_COUNT) + PAD_COUNT) % PAD_COUNT;
};

// Играем удар пэда. time — время аудиоконтекста (по умолчанию сейчас), extraDb — дополнительное
// ослабление (например, громкость лупа). Микшер пэда применяется всегда.
export function playDrum(idx: number, velocity = 1, time = context.currentTime, extraDb = 0): void {
  const mixDb = (drumsConfig as unknown as Record<string, number>)[`pad${idx}`];
  const v = Math.min(1, Math.max(0.03, velocity * dbToGain(mixDb + extraDb)));
  getSampler(drumsConfig.kit).triggerAttack(PADS[idx].note, time, v);
}

export function drumsAllOff(): void { for (const s of Object.values(samplers)) s.releaseAll(); }
