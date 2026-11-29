import { WebMidi } from 'webmidi';
import { PolySynth, Synth, Reverb, Analyser, Sampler, Buffer, start, Destination, context } from 'tone';
import {getEnharmonicNote} from '@/enharmonic';
import { notes } from './notes';
// import {setupAnalyser} from '@/sphere';
import {initGui} from '@/gui';
import { updateBPM } from './bpm';
import { pushHistory } from './planes';
import { logLag } from './lag';
import { playDrum, padIndex, drumsConfig } from './drums';
import { loopHit } from './loop';
import { hitPad } from './planes';

// Пэды идут отдельным MIDI-каналом (1–16). Канал задаётся в GUI; 0 — пэды выключены.
const seenChannels = new Set();
const logChannelOnce = (ch, note) => {
  if (seenChannels.has(ch)) return;
  seenChannels.add(ch);
  console.log(`MIDI канал ${ch}: нота ${note} — если это пэд, укажите этот канал в GUI → Pads`);
};

// mp3-сэмплы soundfont начинаются с ~20-25 мс тишины (задержка кодера) — она
// воспринимается как лаг нажатия. После загрузки обрезаем тихое начало каждого буфера.
const SILENCE_THRESHOLD = 0.003; // ≈ -50 dBFS
const MIN_TRIM_SECONDS = 0.005;  // меньше 5 мс не трогаем
const PREROLL_SECONDS = 0.002;   // оставляем 2 мс до первого слышимого сэмпла
function trimSampleStarts(instr) {
  let trimmed = 0;
  const rate = context.sampleRate;
  const preroll = Math.round(PREROLL_SECONDS * rate);
  for (const buf of instr._buffers?._buffers?.values?.() || []) {
    try {
      const audio = buf.buffer;
      if (!audio || audio.duration < 0.05) continue;
      const data = audio.getChannelData(0);
      let start = 0;
      while (start < data.length && Math.abs(data[start]) < SILENCE_THRESHOLD) start++;
      if (start / rate < MIN_TRIM_SECONDS) continue;
      start = Math.max(0, start - preroll);
      const cut = context.createBuffer(audio.numberOfChannels, audio.length - start, audio.sampleRate);
      for (let ch = 0; ch < audio.numberOfChannels; ch++) audio.copyFromChannel(cut.getChannelData(ch), ch, start);
      buf.buffer = cut;
      trimmed++;
    } catch (err) {
      console.warn('Не удалось обрезать сэмпл', err);
    }
  }
  console.log(`Sampler ready, обрезано тихое начало у ${trimmed} сэмплов`);
}

// Кэшируем сэмплы в Cache Storage поверх короткого HTTP-кэша GitHub Pages
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
}

// decay задаётся один раз: сеттер Reverb.decay на каждое присваивание перегенерирует impulse response
const reverb = new Reverb({ decay: 2.5, wet: 0.25 }).toDestination();

const SALAMANDER = { lib: 'Salamander', instrument: 'grand-piano', baseUrl: 'https://tonejs.github.io/audio/salamander/' };
// В репозитории Tone лежат 4 сэмпла на октаву: A, C, D#, F# (файлы названы Ds/Fs); остальные ноты Sampler транспонирует
const SALAMANDER_URLS = {};
for (let o = 0; o <= 7; o++) {
  SALAMANDER_URLS[`A${o}`] = `A${o}.ogg`;
  SALAMANDER_URLS[`C${o + 1}`] = `C${o + 1}.ogg`;
  // выше A7 лежат только A7 и C8
  if (o < 7) {
    SALAMANDER_URLS[`D#${o + 1}`] = `Ds${o + 1}.ogg`;
    SALAMANDER_URLS[`F#${o + 1}`] = `Fs${o + 1}.ogg`;
  }
}

const initInstrument = ({ lib, instrument }) => {
  const isSalamander = lib === SALAMANDER.lib;
  const baseUrl = isSalamander ? SALAMANDER.baseUrl : `https://gleitz.github.io/midi-js-soundfonts/${lib}/${instrument}/`;
  const instr = new Sampler({
    // Salamander Grand Piano (Yamaha C5) — Alexander Holm, CC-BY 3.0; ogg вместо mp3
    urls: isSalamander ? SALAMANDER_URLS : notes(1, 7, '.mp3'),
    attack: 0.01,  // Время нарастания (сек)
    release: 0.5,  // Время затухания
    baseUrl, //`/sounds/${instrument}/`, // 
    onload: () => trimSampleStarts(instr),
  }).toDestination();
  
  instr.connect(reverb);

  // Проба первого семпла: если CDN недоступен, Sampler молчит — включаем синтез-запас
  // ВАЖНО: у Sampler нет публичного baseUrl (instr.baseUrl → undefined → адрес «undefinedA0.ogg» → вечный fallback)
  const firstUrl = baseUrl + (isSalamander ? 'A0.ogg' : 'C4.mp3');
  // onload нельзя передавать null: Tone 15 вызывает this.onload() как функцию → TypeError → ложный fallback
  const probe = new Buffer(firstUrl, () => {}, (err) => {
    console.warn('Семплы не загрузились, включено синтезированное фортепиано:', firstUrl, err?.message || err);
    probes = probes.filter(p => p !== probe);
    instr.dispose();
    onInstrumentReady(fallbackPiano());
  });
  probes.push(probe);
  return instr;
}

let probes = [];
let onInstrumentReady = () => {};

// Запасное фортепиано с интерфейсом Sampler (triggerAttack/triggerRelease/release/connect)
const fallbackPiano = () => {
  const synth = new PolySynth(Synth, { volume: -10, maxPolyphony: 32, oscillator: { type: 'triangle' }, envelope: { attack: 0.005, decay: 0.4, sustain: 0.3, release: 1 } }).toDestination();
  synth.connect(reverb);
  return {
    triggerAttack: (n, t, v) => synth.triggerAttack(n, t, v),
    triggerRelease: (n) => synth.triggerRelease(n),
    connect: (x) => synth.connect(x),
    // PolySynth не имеет .envelope — меняется через set(), иначе присваивание бросает TypeError
    get release() { return synth.get().envelope.release; },
    set release(v) { synth.set({ envelope: { release: v } }); },
  };
};

const config = { lib: 'MusyngKite', instrument: 'violin-mp3', currentBPM: 0, padChannel: 10 };

let piano = initInstrument(
  initGui(config, (args) => {
    probes.forEach(p => p.dispose()); probes = [];
    piano = initInstrument(args);
  })
);

// Проба не может подменить инструмент напрямую (piano ещё не присвоен) — через колбэк
onInstrumentReady = (inst) => { piano = inst; };

window.addEventListener('click', async () => {
  await start();

  const analyser = new Analyser("fft", 32);
  piano.connect(analyser);
  // setupAnalyser(analyser);

  document.getElementById('press')?.remove()
});

const activeNotes = {};

// performance.now(): монотонные часы с суб-миллисекундной точностью, тот же таймлайн, что и у e.timestamp
// Общая точка входа для «нота нажата»: MIDI и клавиатура компьютера идут одним путём,
// поэтому лупер, визуал и темп по ударам работают одинаково.
// Объявлены на уровне модуля, а не внутри WebMidi.enable: обработчики клавиатуры
// компьютера ниже по файлу должны видеть их независимо от того, подключён ли MIDI.
const noteOn = (noteNumber, noteKey, velocity) => {
  // Пэд → барабан: одна атака без ноты удержания, своя клетка на дорожке снизу
  if (padIndex(noteNumber) >= 0 && noteNumber >= drumsConfig.padBase && noteNumber < drumsConfig.padBase + 8) {
    const idx = padIndex(noteNumber);
    playDrum(idx, velocity, context.currentTime);
    loopHit(idx, velocity); // во время записи лупа попадает в бит
    hitPad(idx, velocity);
    updateBPM(config, `pad${noteNumber}`);
    return;
  }

  const startTime = performance.now();
  activeNotes[noteKey] = {
    startTime,
    update: pushHistory({ note: noteKey, startTime, endTime: startTime + 1000000, duration: 1000000, velocity }),
  };
  // Явное время: без него Tone берёт context.now() = currentTime + lookAhead (0.1 с по умолчанию),
  // то есть планирует ноту на 100 мс вперёд — это и воспринималось как лаг.
  logLag(noteKey, null, () => piano.triggerAttack(noteKey, context.currentTime, velocity));
  updateBPM(config, noteKey);
};

const noteOff = (noteKey) => {
  if (!activeNotes[noteKey]) return;
  const { startTime, update } = activeNotes[noteKey];
  const endTime = performance.now();
  const duration = endTime - startTime;
  piano.release = Math.min(duration * 0.7, 3); // release = 70% от длительности
  piano.triggerRelease(noteKey);
  update({ note: noteKey, duration, startTime, endTime });
  delete activeNotes[noteKey];
};

WebMidi.enable(err => {
  if (err) {
    console.log("WebMidi не доступен:", err);
    return;
  }

  const keyboard = WebMidi.inputs[0];

  keyboard?.addListener('noteon', e => {
    const note = e.note.name + (e.note.accidental || '') + e.note.octave;
    const noteKey = getEnharmonicNote(note);
    logChannelOnce(e.message.channel, noteKey);
    // Пэды Arturia шлют ноты на своём канале — считаем их барабанами независимо от номера ноты
    if (config.padChannel > 0 && e.message.channel === config.padChannel) {
      const idx = padIndex(e.note.number);
      playDrum(idx, e.velocity, context.currentTime);
      loopHit(idx, e.velocity);
      hitPad(idx, e.velocity);
      updateBPM(config, `pad${e.note.number}`);
      return;
    }
    noteOn(-1, noteKey, e.velocity);
  });

  keyboard?.addListener('noteoff', e => {
    const note = e.note.name + (e.note.accidental || '') + e.note.octave;
    if (config.padChannel > 0 && e.message.channel === config.padChannel) return;
    noteOff(getEnharmonicNote(note));
  });

  // ---- Фейдеры Arturia → микшер ----
  // Стандартная прошивка Arturia: CC 20–27 — фейдеры 1–8, CC 28 — фейдер 9.
  // Каждое движение фейдера пишется в консоль (CC N: значение) — если номера не совпали,
  // поправьте FADER_CC ниже.
  const FADER_CC = { pads: 20, master: 28 }; // фейдеры 1–8 → CC 20–27, фейдер 9 → CC 28
  const ccToDb = (v) => Math.round((v / 127) * 48 - 24); // 0…127 → −24…+24 dB (64 ≈ 0 dB)
  keyboard?.addListener('controlchange', (e) => {
    const cc = e.controller.number, v = e.value * 127;
    console.log(`CC ${cc}: ${Math.round(v)}`);
    const idx = cc - FADER_CC.pads;
    if (idx >= 0 && idx < 8) { drumsConfig['pad' + idx] = ccToDb(v); window.dispatchEvent(new CustomEvent('ui-faders-cc', { detail: { idx, db: ccToDb(v) } })); return; }
    if (cc === FADER_CC.master) { Destination.volume.value = ccToDb(v); window.dispatchEvent(new CustomEvent('ui-faders-cc', { detail: { idx: 8, db: ccToDb(v) } })); }
  });

});

// ---------- Клавиатура компьютера ----------
// Белые: a s d f g h j k l ; (C4…E5); чёрные: w e t y u o p (C#4…D#5);
// барабаны: z x c v b n m , . — пэды 1–8 подряд (девятая клавиша — снова 1-й пэд)
// Клавиши заданы физическими кодами (e.code), а не символами — раскладка (рус/англ) не влияет
const KEY_WHITE = { KeyA: 'C4', KeyS: 'D4', KeyD: 'E4', KeyF: 'F4', KeyG: 'G4', KeyH: 'A4', KeyJ: 'B4', KeyK: 'C5', KeyL: 'D5', Semicolon: 'E5', Quote: 'F5' };
const KEY_BLACK = { KeyW: 'C#4', KeyE: 'D#4', KeyT: 'F#4', KeyY: 'G#4', KeyU: 'A#4', KeyO: 'C#5', KeyP: 'D#5', BracketRight: 'F#5' };
const KEY_DRUMS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period'];
const KEY_VELOCITY = 0.8;

const isTyping = (e) => {
  const t = e.target;
  return t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};
const noteNumberByName = (name) => {
  const m = /^([A-G])(#?)(-?\d)$/.exec(name);
  if (!m) return -1;
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
  return 12 * (Number(m[3]) + 1) + base + (m[2] ? 1 : 0);
};

// Страховка: если браузер не дал физический код (пустой e.code на keyup при русской раскладке на macOS),
// ищем ноту по символу латинской клавиши (e.key в нижнем регистре)
const KEY_BY_CHAR = { a: 'C4', s: 'D4', d: 'E4', f: 'F4', g: 'G4', h: 'A4', j: 'B4', k: 'C5', l: 'D5', ';': 'E5', "'": 'F5', w: 'C#4', e: 'D#4', t: 'F#4', y: 'G#4', u: 'A#4', o: 'C#5', p: 'D#5', ']': 'F#5' };
const noteNameOf = (e) => KEY_WHITE[e.code] ?? KEY_BLACK[e.code] ?? KEY_BY_CHAR[String(e.key).toLowerCase()];

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
  const k = e.code;
  if (KEY_DRUMS.includes(k)) {
    const idx = KEY_DRUMS.indexOf(k) % 8;
    playDrum(idx, KEY_VELOCITY, context.currentTime);
    loopHit(idx, KEY_VELOCITY);
    hitPad(idx, KEY_VELOCITY);
    updateBPM(config, `pad${drumsConfig.padBase + idx}`);
    e.preventDefault();
    return;
  }
  const name = noteNameOf(e);
  if (!name) return;
  e.preventDefault();
  noteOn(noteNumberByName(name), getEnharmonicNote(name), KEY_VELOCITY);
});

window.addEventListener('keyup', (e) => {
  const name = noteNameOf(e);
  if (!name) return;
  const noteKey = getEnharmonicNote(name);
  // Ноту, зажатую нами, отпускаем всегда: фокус мог уйти в поле ввода (клик по панели
  // во время удержания), и isTyping иначе проглотил бы keyup — нота зависла бы навсегда.
  const typing = isTyping(e), held = noteKey in activeNotes;
  if (typing && !held) return;
  noteOff(noteKey);
});

// При потере фокуса окна (Cmd+Tab, клик по другому окну) keyup не приходит — глушим всё зажатое
const releaseAllNotes = () => Object.keys(activeNotes).forEach(noteOff);
window.addEventListener('blur', releaseAllNotes);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAllNotes(); });