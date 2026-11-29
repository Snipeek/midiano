import { getEnharmonicNote } from "./enharmonic";

const NOTES = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];

/** Таблица «нота → файл» для soundfont (A0…Ab7: ниже A0 в soundfont нет сэмплов). Параметры start/end/type не используются — оставлены для совместимости. */
export const notes = (_start = 0, _end = 7, type = '.mp3'): Record<string, string> => {
    const res: Record<string, string> = {};

    const startOctave = 0; // A0
    const endOctave = 7;   // Gb7
  
    for (let octave = startOctave; octave <= endOctave; octave++) {
      for (const note of NOTES) {
        // В soundfont нижняя нота — A0: C0…Ab0 не существуют и дают 404 (Sampler ждёт все файлы)
        if (octave === 0 && NOTES.indexOf(note) < NOTES.indexOf('A')) continue;
        const key = getEnharmonicNote(note + octave);

        res[key] = key + type;
      }
    }

    return res;
  }