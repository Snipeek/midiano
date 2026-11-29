import { MembraneSynth, Transport, Destination } from 'tone';

export const metronomeConfig = {
  on: false,
  bpm: 90,
  beatsPerBar: 4,      // первая доля такта — акцент
  volume: -6,          // dB
};

// Короткие щелчки: акцент на первой доле, обычный — на остальных
const accent = new MembraneSynth({
  pitchDecay: 0.002,
  octaves: 1,
  envelope: { attack: 0.001, decay: 0.04, sustain: 0 },
}).toDestination();
const click = new MembraneSynth({
  pitchDecay: 0.002,
  octaves: 1,
  envelope: { attack: 0.001, decay: 0.025, sustain: 0 },
}).toDestination();

let beat = 0;
let eventId = null;

function applySettings() {
  Transport.bpm.value = metronomeConfig.bpm;
  accent.volume.value = metronomeConfig.volume + 4;
  click.volume.value = metronomeConfig.volume;
}

export function setMetronome(on) {
  metronomeConfig.on = on;
  applySettings();
  if (on) {
    beat = 0;
    // scheduleRepeat сам планирует вперёд на lookAhead — для метронома это нужно
    eventId = Transport.scheduleRepeat((time) => {
      const isDownbeat = beat % metronomeConfig.beatsPerBar === 0;
      (isDownbeat ? accent : click).triggerAttackRelease(isDownbeat ? 'G5' : 'C5', 0.03, time);
      beat++;
    }, '4n');
    Transport.start();
  } else {
    if (eventId !== null) Transport.clear(eventId);
    eventId = null;
    Transport.stop();
  }
}

export function updateMetronome() {
  applySettings();
}
