const enharmonicMap: Record<string, string> = {
  'A#': 'Bb',
  'C#': 'Db',
  'D#': 'Eb',
  'F#': 'Gb',
  'G#': 'Ab'
};

export const getEnharmonicNote = (note: string): string => {
    if (note.length === 2) return note;

    const a = note[0] + note[1], b = note.slice(2);

    for (const key in enharmonicMap) {
        if (a === key)
            return enharmonicMap[key] + b;
    }

    return note;
}