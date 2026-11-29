// Ударная установка на сэмплах: 8 пэдов контроллера → инструменты.
// Сэмлы — наборы из репозитория Tonejs/audio (CC0), лежат в public/drums[/<Набор>].
// Все наборы имеют одинаковый состав из 6 файлов, поэтому карта нот общая.
import { Sampler, Gain, Destination, context, dbToGain } from 'tone';

// Метка набора → подпапка в public/drums ('' — корневая акустика, как раньше)
export const DRUM_KITS = {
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

export const drumsConfig = {
  volume: -4, // dB, общая шина всех барабанов
  kit: 'Акустика', // текущий набор (метка из DRUM_KITS)
  padBase: 36, // MIDI-нота первого пэда (у Arturia обычно 36 = C1; уточняется по логу в консоли)
  // Микшер: громкость каждого барабана, dB (0 = как есть, минус — тише). Действует и на живые удары, и на луп
  pad0: 0, pad1: 0, pad2: 0, pad3: 0, pad4: 0, pad5: 0, pad6: 0, pad7: 0,
};

const bus = new Gain(drumsConfig.volume).toDestination();
// Плавно (20 мс): нет щелчка и надёжно применяется во время звучащих ударов
export function updateDrums() { bus.volume.rampTo(drumsConfig.volume, 0.02); }

const BASE = import.meta.env.BASE_URL + 'drums/';
const URLS = { C1: 'kick.mp3', D1: 'snare.mp3', E1: 'hihat.mp3', F1: 'tom1.mp3', G1: 'tom2.mp3', A1: 'tom3.mp3' };
// Один сэмплер: нота → сэмпл. Пэды 7–8 — те же сэмплы с другой высотой (полноценных crash/clap в наборах нет).
// Сэмплер на каждый набор, создаётся лениво при первом выборе и остаётся в кэше (повторное переключение мгновенно).
const samplers = {};
const getSampler = (kit) => {
  const dir = DRUM_KITS[kit] ?? '';
  return samplers[dir] ??= new Sampler({ urls: URLS, baseUrl: BASE + (dir ? dir + '/' : '') }).connect(bus);
};
const sampler = getSampler(drumsConfig.kit);
export const drumsReady = sampler.loaded;

// Смена набора: гасим звучащие удары старого и начинаем грузить новый (удары до окончания загрузки молча пропускаются)
export function setDrumKit(kit) {
  drumsAllOff();
  drumsConfig.kit = kit in DRUM_KITS ? kit : 'Акустика';
  getSampler(drumsConfig.kit);
}

export const PADS = [
  { label: 'kick',  note: 'C1' },
  { label: 'snare', note: 'D1' },
  { label: 'hat',   note: 'E1' },
  { label: 'clap',  note: 'D3' }, // snare на две октавы выше — короткий «клэп»
  { label: 'tom1',  note: 'F1' },
  { label: 'tom2',  note: 'G1' },
  { label: 'hat+',  note: 'E2' }, // hihat выше и короче
  { label: 'crash', note: 'A2' }, // tom3 на октаву выше — длинный звонкий удар
];
export const PAD_COUNT = PADS.length;

// Номер пэда 0..7: ноты идут подряд от padBase; всё вне диапазона — по остатку, чтобы не терять удары
export const padIndex = (note) => {
  const i = note - drumsConfig.padBase;
  return i >= 0 && i < PAD_COUNT ? i : ((note % PAD_COUNT) + PAD_COUNT) % PAD_COUNT;
};

// Играем удар пэда. time — время аудиоконтекста (по умолчанию сейчас), extraDb — дополнительное
// ослабление (например, громкость лупа). Микшер пэда применяется всегда.
export function playDrum(idx, velocity = 1, time = context.currentTime, extraDb = 0) {
  const mixDb = drumsConfig['pad' + idx] || 0;
  const v = Math.min(1, Math.max(0.03, velocity * dbToGain(mixDb + extraDb)));
  getSampler(drumsConfig.kit).triggerAttack(PADS[idx].note, time, v);
}

export function drumsAllOff() { for (const s of Object.values(samplers)) s.releaseAll(); }
