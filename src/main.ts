import { WebMidi, type Input, type MessageEvent, type NoteMessageEvent, type ControlChangeMessageEvent } from 'webmidi';
import { PolySynth, Synth, Reverb, Analyser, Sampler, start, Destination, context, LFO, Gain, Frequency, Signal, WaveShaper, type ToneBufferSource } from 'tone';
import { getEnharmonicNote } from '@/enharmonic';
import { notes } from './notes';
import { openSoundLayers } from './domain/open-sounds';
// import {setupAnalyser} from '@/sphere';
import { applyTempo, initGui } from '@/gui';
import { updateBPM } from './bpm';
import { pushHistory, hitPad, HELD_DURATION, type NoteItem } from './planes';
import { logLag } from './lag';
import { metronomeConfig, setMetronome } from './metronome';
import { playDrum, padIndex, drumsConfig } from './drums';
import { loop, loopConfig, loopHit, loopPlay, loopStop, loopToggle } from './loop';
import { KEY_WHITE, KEY_BLACK, KEY_DRUMS } from './keys';
import { PAD_COUNT } from './domain/pads';
import { onPracticeChange, practiceActive, practiceNoteOn } from './practice';
import { logMidi } from './midi-log';
import { CC_PADS, CC_FADERS, CC_KNOBS, isKeyLabTransportPort, keyLabDawCcAction, keyLabTempoStep, keyLabTransportAction, type TransportAction } from './domain/midi-map';
import { midiFromName, midiToName } from './domain/song';
import { clampBpm } from './domain/tempo';
import { createPlayModes, playModes } from './domain/play-modes';

// Пэды идут отдельным MIDI-каналом (1–16). Канал задаётся в GUI; 0 — пэды выключены.
const seenChannels = new Set<number>();
const logChannelOnce = (ch: number, note: string): void => {
  if (seenChannels.has(ch)) return;
  seenChannels.add(ch);
  console.log(`MIDI канал ${ch}: нота ${note} — если это пэд, укажите этот канал в GUI → Pads`);
};

// mp3-сэмплы soundfont начинаются с ~20-25 мс тишины (задержка кодера) — она
// воспринимается как лаг нажатия. После загрузки обрезаем тихое начало каждого буфера.
const SILENCE_THRESHOLD = 0.003; // ≈ -50 dBFS
const MIN_TRIM_SECONDS = 0.005;  // меньше 5 мс не трогаем
const PREROLL_SECONDS = 0.002;   // оставляем 2 мс до первого слышимого сэмпла
function trimSampleStarts(instr: Sampler): void {
  let trimmed = 0;
  const rate = context.sampleRate;
  const preroll = Math.round(PREROLL_SECONDS * rate);
  // Приватное хранилище буферов Sampler (Tone не отдаёт его публично); безопасные пробросы через unknown
  const store = (instr as unknown as { _buffers?: { _buffers?: Map<string, { buffer: AudioBuffer }> } })._buffers?._buffers;
  for (const buf of store?.values?.() ?? []) {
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
const SALAMANDER_URLS: Record<string, string> = {};
for (let o = 0; o <= 7; o++) {
  SALAMANDER_URLS[`A${o}`] = `A${o}.ogg`;
  SALAMANDER_URLS[`C${o + 1}`] = `C${o + 1}.ogg`;
  // выше A7 лежат только A7 и C8
  if (o < 7) {
    SALAMANDER_URLS[`D#${o + 1}`] = `Ds${o + 1}.ogg`;
    SALAMANDER_URLS[`F#${o + 1}`] = `Fs${o + 1}.ogg`;
  }
}

/** Минимальный интерфейс инструмента, которым играют ноты: Sampler или запасной синтезатор. */
type Instrument = {
  triggerAttack: (note: string, time?: number, velocity?: number) => void;
  triggerRelease: (note: string) => void;
  release: Sampler['release'];
  connect: (destination: Parameters<Sampler['connect']>[0]) => unknown;
  dispose: () => void;
};
type InstrumentArgs = { lib: string; instrument: string };

// Общий сигнал в центах подключается к каждому голосу и сохраняется при смене инструмента.
const BEND_CENTS = 200;
const VIBRATO_CENTS = 50;
const pitchBend = new Signal(0);
const pitchModulation = new Gain(1);
const vibratoDepth = new Gain(0);
pitchBend.connect(pitchModulation);
new LFO({ frequency: 5, min: -1, max: 1 }).connect(vibratoDepth).start();
vibratoDepth.connect(pitchModulation);

// Смещение складывается с исходной скоростью голоса, которая уже учитывает
// транспонирование сэмпла.
const MAX_PITCH_CENTS = BEND_CENTS + VIBRATO_CENTS;
const normalizedPitch = new Gain(1 / MAX_PITCH_CENTS);
const playbackRateOffset = new WaveShaper(value => 2 ** (value * MAX_PITCH_CENTS / 1200) - 1, 4097);
pitchModulation.connect(normalizedPitch);
normalizedPitch.connect(playbackRateOffset);

type SamplerVoice = Pick<ToneBufferSource, 'onended' | 'playbackRate'>;

class ExpressiveSynth extends Synth {
  constructor(...args: ConstructorParameters<typeof Synth>) {
    super(...args);
    pitchModulation.connect(this.detune);
  }

  dispose(): this {
    pitchModulation.disconnect(this.detune);
    return super.dispose();
  }
}

const initInstrument = ({ lib, instrument }: InstrumentArgs): Instrument => {
  const isSalamander = lib === SALAMANDER.lib;
  const openLayers = openSoundLayers(lib, instrument);
  const baseUrl = openLayers ? `${import.meta.env.BASE_URL}sounds/open/${lib}/${instrument}/`
    : isSalamander ? SALAMANDER.baseUrl : `https://gleitz.github.io/midi-js-soundfonts/${lib}/${instrument}/`;
  const layers = openLayers ?? [{ minVelocity: 0, urls: isSalamander ? SALAMANDER_URLS : notes(1, 7, '.mp3') }];
  const detachVoices = new Map<SamplerVoice, () => void>();
  let disposed = false;
  const onError = (error: Error): void => {
    if (disposed) return;
    console.warn('Семплы не загрузились, включено синтезированное фортепиано:', baseUrl, error);
    onInstrumentReady(fallbackPiano());
  };
  const samplers = layers.map(({ minVelocity, urls }) => {
    const sampler = new Sampler({
      urls,
      attack: 0.01,
      release: 0.5,
      baseUrl,
      onload: () => { if (!disposed) trimSampleStarts(sampler); },
      onerror: onError,
    }).toDestination();
    sampler.connect(reverb);
    // Tone 15 хранит созданные голоса Sampler в приватной карте MIDI-нот.
    const voices = (sampler as unknown as { _activeSources: Map<number, SamplerVoice[]> })._activeSources;
    return { minVelocity, sampler, voices };
  }).reverse();
  return {
    triggerAttack(note, time, velocity = 1) {
      const layer = samplers.find(({ minVelocity }) => Math.round(velocity * 127) >= minVelocity);
      if (!layer?.sampler.loaded) return;
      const { sampler, voices } = layer;
      sampler.triggerAttack(note, time, velocity);
      const noteVoices = voices.get(Frequency(note).toMidi());
      const voice = noteVoices?.[noteVoices.length - 1];
      if (!voice) return;
      const voiceRateOffset = new Gain(voice.playbackRate.value);
      playbackRateOffset.connect(voiceRateOffset);
      voiceRateOffset.connect(voice.playbackRate);
      const detach = () => {
        playbackRateOffset.disconnect(voiceRateOffset);
        voiceRateOffset.dispose();
        detachVoices.delete(voice);
      };
      detachVoices.set(voice, detach);
      const onEnded = voice.onended;
      voice.onended = (source) => {
        detach();
        onEnded(source);
      };
    },
    triggerRelease: note => samplers.forEach(({ sampler }) => sampler.triggerRelease(note)),
    get release() { return samplers[0].sampler.release; },
    set release(value) { samplers.forEach(({ sampler }) => { sampler.release = value; }); },
    connect: destination => samplers.forEach(({ sampler }) => sampler.connect(destination)),
    dispose() {
      disposed = true;
      detachVoices.forEach(detach => detach());
      samplers.forEach(({ sampler }) => sampler.dispose());
    },
  };
}

let onInstrumentReady: (inst: Instrument) => void = () => {};

// Запасное фортепиано с интерфейсом Sampler (triggerAttack/triggerRelease/release/connect)
const fallbackPiano = (): Instrument => {
  // maxPolyphony в Tone 15 задаётся отдельно (в options голоса игнорируется); значение по умолчанию — 32
  const synth = new PolySynth(ExpressiveSynth, { volume: -10, oscillator: { type: 'triangle' }, envelope: { attack: 0.005, decay: 0.4, sustain: 0.3, release: 1 } }).toDestination();
  synth.connect(reverb);
  return {
    triggerAttack: (note, time, velocity) => synth.triggerAttack(note, time, velocity),
    triggerRelease: (note) => synth.triggerRelease(note),
    connect: (destination) => synth.connect(destination),
    dispose: () => { synth.dispose(); },
    // PolySynth не имеет .envelope — меняется через set(), иначе присваивание бросает TypeError
    get release() { return (synth.get() as { envelope: { release: number } }).envelope.release; },
    set release(v) { synth.set({ envelope: { release: v } }); },
  };
};

const config = { lib: 'MusyngKite', instrument: 'violin-mp3', currentBPM: 0, padChannel: 10 };

let piano: Instrument = initInstrument(
  initGui(config, (args: InstrumentArgs) => {
    setPiano(initInstrument(args));
  }, () => releaseAllNotes(false))
);

const setPiano = (instrument: Instrument): void => {
  releaseAllNotes();
  piano.dispose();
  piano = instrument;
};

// При ошибке загрузки переключаемся на запасной синтезатор.
onInstrumentReady = (inst) => setPiano(inst);

window.addEventListener('click', async () => {
  await start();

  const analyser = new Analyser("fft", 32);
  piano.connect(analyser);
  // setupAnalyser(analyser);

  document.getElementById('press')?.remove()
});

type ActiveNote = {
  startTime: number;
  instrument: Instrument | null;
  sources: Set<string>;
  update: (updates: Partial<NoteItem>) => void;
};
const activeNotes: Record<string, ActiveNote> = {};
const KEYBOARD_SOURCE = 'computer';
const sustainDown = new Set<string>();
const sustainedNotes = new Map<string, { source: string; release: () => void }>();

const releaseSustainedNote = (noteKey: string): void => {
  const note = sustainedNotes.get(noteKey);
  if (!note) return;
  sustainedNotes.delete(noteKey);
  note.release();
};

const releasePedal = (source: string): void => {
  sustainDown.delete(source);
  for (const [noteKey, note] of sustainedNotes) {
    if (note.source === source) releaseSustainedNote(noteKey);
  }
};

// performance.now(): монотонные часы с суб-миллисекундной точностью, тот же таймлайн, что и у e.timestamp
// Общая точка входа для «нота нажата»: MIDI и клавиатура компьютера идут одним путём,
// поэтому лупер, визуал и темп по ударам работают одинаково.
// Объявлены на уровне модуля, а не внутри WebMidi.enable: обработчики клавиатуры
// компьютера ниже по файлу должны видеть их независимо от того, подключён ли MIDI.
//
// Удар по пэду — единая точка: звук, запись в луп, вспышка на дорожке, учёт темпа.
// noteNumber — MIDI-нота пэда (для метки темпа), idx — номер пэда 0..PAD_COUNT-1.
const triggerPad = (idx: number, noteNumber: number, velocity: number): void => {
  playDrum(idx, velocity, context.currentTime);
  loopHit(idx, velocity); // во время записи лупа попадает в бит
  hitPad(idx, velocity);
  updateBPM(config, `pad${noteNumber}`);
};

const noteOn = (noteNumber: number, noteKey: string, velocity: number, source: string): void => {
  if (activeNotes[noteKey]) {
    activeNotes[noteKey].sources.add(source);
    return;
  }

  releaseSustainedNote(noteKey);

  const startTime = performance.now();
  const practiceResult = practiceNoteOn(noteNumber, startTime);
  const sounding = practiceResult !== 'wrong';
  activeNotes[noteKey] = {
    startTime,
    instrument: sounding ? piano : null,
    sources: new Set([source]),
    update: pushHistory({
      note: noteKey, midi: noteNumber, practiceResult,
      startTime, endTime: startTime + HELD_DURATION, duration: HELD_DURATION, velocity,
    }),
  };
  if (!sounding) return;

  // Явное время: без него Tone берёт context.now() = currentTime + lookAhead (0.1 с по умолчанию),
  // то есть планирует ноту на 100 мс вперёд — это и воспринималось как лаг.
  logLag(noteKey, null, () => piano.triggerAttack(noteKey, context.currentTime, velocity));
  updateBPM(config, noteKey);
};

const noteOff = (noteKey: string, source: string, arpeggiated = false): void => {
  const active = activeNotes[noteKey];
  if (!active?.sources.delete(source) || active.sources.size) return;
  const { startTime, instrument, update } = active;
  const endTime = performance.now();
  const duration = endTime - startTime;
  delete activeNotes[noteKey];
  update({ duration, endTime });
  if (!instrument) return;

  const release = (): void => {
    instrument.release = arpeggiated ? 0.025 : Math.min(duration * 0.7, 3);
    instrument.triggerRelease(noteKey);
  };
  if (!arpeggiated && sustainDown.has(source)) sustainedNotes.set(noteKey, { source, release });
  else release();
};

const noteKeyFor = (midi: number): string => getEnharmonicNote(midiToName(midi));
const modes = createPlayModes(
  playModes,
  () => loopConfig.bpm,
  ({ midi, source, velocity }, arpeggiated) => noteOn(midi, noteKeyFor(midi), velocity, arpeggiated ? `arp:${source}` : source),
  ({ midi, source }, arpeggiated) => noteOff(noteKeyFor(midi), arpeggiated ? `arp:${source}` : source, arpeggiated),
);
let wasPracticing = practiceActive();
onPracticeChange(() => {
  if (practiceActive() && !wasPracticing) releaseAllNotes();
  wasPracticing = practiceActive();
});

const midiSource = (input: Input, channel: number): string => `${input.id}:${channel}`;

const handleTransport = (action: TransportAction): void => {
  if (action === 'metronome') {
    setMetronome(!metronomeConfig.on);
    return;
  }
  if (action === 'stop' || (action === 'loop' && loop.state !== 'idle')) {
    loopStop(false);
    return;
  }
  if (action === 'record') {
    // При записи в сохранённый луп сначала запускаем его, чтобы включить овердаб.
    if (loop.state === 'idle' && loop.hits.length) loopPlay();
    loopToggle();
  } else if (loop.state === 'idle') {
    loopPlay();
  }
};

void WebMidi.enable().then(() => {
  const onNoteOn = (input: Input, e: NoteMessageEvent): void => {
    logChannelOnce(e.message.channel, noteKeyFor(e.note.number));
    // Пэды Arturia шлют ноты на своём канале — считаем их барабанами независимо от номера ноты
    if (config.padChannel > 0 && e.message.channel === config.padChannel) {
      triggerPad(padIndex(e.note.number), e.note.number, e.note.attack);
      return;
    }
    modes.press(midiSource(input, e.message.channel), e.note.number, e.note.attack, practiceActive());
  };

  const onNoteOff = (input: Input, e: NoteMessageEvent): void => {
    modes.lift(midiSource(input, e.message.channel), e.note.number);
  };

  // ---- Питч-колесо: ±1 → ±2 полутона; отпущено = 0 ----
  const onBend = ({ value }: MessageEvent): void => {
    if (typeof value !== 'number') return;
    pitchBend.value = Math.round(value * BEND_CENTS);
  };

  // ---- CC контроллера → пэды и микшер (карта снята с лога, см. domain/midi-map.ts) ----
  // CC 20–27 — это кнопки-пэды (127 при нажатии, 0 при отпускании), а не фейдеры.
  // Фейдеры 1–8 → громкость пэдов, фейдер 9 → мастер (Destination).
  const ccToDb = (v: number): number => Math.round((v / 127) * 48 - 24); // 0…127 → −24…+24 dB (64 ≈ 0 dB)
  const onCc = (input: Input, e: ControlChangeMessageEvent): void => {
    const cc = e.controller.number, v = Math.round(Number(e.value ?? 0) * 127);
    const tempoStep = keyLabTempoStep(input.name, e.message.channel, cc, e.rawValue ?? v);
    if (tempoStep !== undefined) {
      const bpm = clampBpm(loopConfig.bpm + tempoStep);
      if (bpm !== loopConfig.bpm) applyTempo(bpm);
      return;
    }
    const action = keyLabDawCcAction(input.name, e.message.channel, cc);
    if (action) {
      if (v > 0) handleTransport(action);
      return;
    }
    if (cc === 64) {
      const source = midiSource(input, e.message.channel);
      if ((e.rawValue ?? v) >= 64) sustainDown.add(source);
      else releasePedal(source);
      return;
    }
    if (cc === 1) { vibratoDepth.gain.value = (v / 127) * VIBRATO_CENTS; return; } // мод-колесо → вибрато
    const kIdx = CC_KNOBS.indexOf(cc);
    if (kIdx >= 0) { window.dispatchEvent(new CustomEvent('ui-knobs-cc', { detail: { idx: kIdx, v } })); return; } // энкодеры → крутилки панели
    const padIdx = CC_PADS.indexOf(cc);
    if (padIdx >= 0) { if (v > 0) triggerPad(padIdx, drumsConfig.padBase + padIdx, v / 127); return; } // 0 — отпускание
    const idx = CC_FADERS.indexOf(cc);
    if (idx >= 0 && idx < PAD_COUNT) { (drumsConfig as unknown as Record<string, number>)['pad' + idx] = ccToDb(v); window.dispatchEvent(new CustomEvent('ui-faders-cc', { detail: { idx, db: ccToDb(v) } })); return; }
    if (idx === PAD_COUNT) { Destination.volume.value = ccToDb(v); window.dispatchEvent(new CustomEvent('ui-faders-cc', { detail: { idx: PAD_COUNT, db: ccToDb(v) } })); }
  };
  // Один набор обработчиков на каждый вход, в том числе подключённый после запуска.
  const watchedInputs = new WeakSet<Input>();
  const watchInputs = (): void => {
    for (const input of WebMidi.inputs) {
      if (watchedInputs.has(input)) continue;
      watchedInputs.add(input);
      const transportPort = isKeyLabTransportPort(input.name);
      input.addListener('midimessage', (event) => {
        if (event.message.type === 'clock' || event.message.type === 'activesensing') return;
        logMidi(input.name, event);
        if (transportPort) {
          const action = keyLabTransportAction(event.message.data);
          if (action) handleTransport(action);
        }
      });
      if (transportPort) continue;
      input.addListener('noteon', e => onNoteOn(input, e));
      input.addListener('noteoff', e => onNoteOff(input, e));
      input.addListener('controlchange', e => onCc(input, e));
      input.addListener('disconnected', () => {
        for (let channel = 1; channel <= 16; channel++) {
          const source = midiSource(input, channel);
          releasePedal(source);
          modes.clearSource(source);
        }
      });
      input.addListener('pitchbend', onBend);
    }
  };
  WebMidi.addListener('portschanged', watchInputs);
  watchInputs();
}).catch((error: unknown) => {
  console.warn('Web MIDI недоступен:', error);
});

// ---------- Клавиатура компьютера ----------
// Белые: a s d f g h j k l ; (C4…E5); чёрные: w e t y u o p (C#4…D#5);
// барабаны: z x c v b n m , . — пэды 1–8 подряд (девятая клавиша — снова 1-й пэд)
// Таблицы клавиш (KEY_WHITE / KEY_BLACK / KEY_DRUMS) — в ./keys.ts, общие с подписями на рулоне
const KEY_VELOCITY = 0.8;

const isTyping = (e: KeyboardEvent): boolean => {
  const t = e.target;
  return t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};
// Страховка: если браузер не дал физический код (пустой e.code на keyup при русской раскладке на macOS),
// ищем ноту по символу латинской клавиши (e.key в нижнем регистре)
const KEY_BY_CHAR: Record<string, string> = { a: 'C4', s: 'D4', d: 'E4', f: 'F4', g: 'G4', h: 'A4', j: 'B4', k: 'C5', l: 'D5', ';': 'E5', "'": 'F5', w: 'C#4', e: 'D#4', t: 'F#4', y: 'G#4', u: 'A#4', o: 'C#5', p: 'D#5', ']': 'F#5' };
const KEY_BY_CODE: Record<string, string> = { ...KEY_WHITE, ...KEY_BLACK };
const noteNameOf = (e: KeyboardEvent): string | undefined => KEY_BY_CODE[e.code] ?? KEY_BY_CHAR[String(e.key).toLowerCase()];

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
  const k = e.code;
  if (KEY_DRUMS.includes(k)) {
    const idx = KEY_DRUMS.indexOf(k) % PAD_COUNT;
    triggerPad(idx, drumsConfig.padBase + idx, KEY_VELOCITY);
    e.preventDefault();
    return;
  }
  const name = noteNameOf(e);
  if (!name) return;
  e.preventDefault();
  modes.press(KEYBOARD_SOURCE, midiFromName(name), KEY_VELOCITY, practiceActive());
});

window.addEventListener('keyup', (e) => {
  const name = noteNameOf(e);
  if (!name) return;
  modes.lift(KEYBOARD_SOURCE, midiFromName(name));
});

// При потере фокуса keyup может не прийти.
const releaseAllNotes = (resetPedals = true): void => {
  if (resetPedals) for (const source of sustainDown) releasePedal(source);
  modes.clear();
  for (const noteKey of sustainedNotes.keys()) releaseSustainedNote(noteKey);
};
window.addEventListener('blur', () => releaseAllNotes());
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAllNotes(); });
