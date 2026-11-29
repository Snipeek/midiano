import { getEnharmonicNote } from "./enharmonic";

export const notes = (start = 0, end = 7, type = '.mp3') => {
    const res = {};

    const notes = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];
    const startOctave = 0; // A0
    const endOctave = 7;   // Gb7
  
    for (let octave = startOctave; octave <= endOctave; octave++) {
      for (const note of notes) {
        // В soundfont нижняя нота — A0: C0…Ab0 не существуют и дают 404 (Sampler ждёт все файлы)
        if (octave === 0 && notes.indexOf(note) < notes.indexOf('A')) continue;
        const key = getEnharmonicNote(note + octave);

        res[key] = key + type;
      }
    }

    return res;
  }