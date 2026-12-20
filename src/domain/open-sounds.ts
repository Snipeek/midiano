type SampleLayer = { minVelocity: number; path: string; notes: string[] };
const banks: Record<string, Record<string, SampleLayer[]>> = {
  "FreePats": {
    "bowed-pad": [{"minVelocity": 0, "path": "", "notes": ["C2", "C3", "C4", "C5", "C6", "C7", "E2", "E3", "E4", "E5", "E6"]}],
    "choir-pad": [{"minVelocity": 0, "path": "", "notes": ["C2", "C3", "C4", "C5", "C6", "C7", "Fs2", "Fs3", "Fs4", "Fs5", "Fs6", "Fs7"]}],
    "concert-harp": [{"minVelocity": 0, "path": "soft/", "notes": ["A2", "A6", "B1", "B3", "B5", "B6", "D4", "D6", "E3", "E5", "F4", "F6", "G3", "G5"]}, {"minVelocity": 91, "path": "strong/", "notes": ["A2", "A6", "B1", "B3", "B5", "B6", "C5", "D2", "D6", "D7", "E1", "E3", "E5", "F2", "F4", "F6", "F7", "G1", "G3", "G5"]}],
    "new-age-pad": [{"minVelocity": 0, "path": "", "notes": ["C2", "C3", "C4", "C5", "C6", "C7", "E2", "E3", "E4", "E5", "E6", "Gs2", "Gs3", "Gs4", "Gs5", "Gs6"]}],
    "sweep-pad": [{"minVelocity": 0, "path": "", "notes": ["C2", "C3", "C4", "C5", "C6", "E2", "E3", "E4", "E5", "Gs2", "Gs3", "Gs4", "Gs5"]}],
    "upright-piano": [{"minVelocity": 0, "path": "", "notes": ["A3", "A4", "A5", "A6", "A7", "B1", "B2", "B7", "C1", "C4", "C5", "C6", "C7", "Ds2", "Ds3", "Ds4", "Ds5", "Ds6", "Ds7", "Fs1", "Fs2", "Fs3", "Fs4", "Fs5", "Fs6", "Fs7"]}]
  },
  "VSCO2": {
    "cello-section": [{"minVelocity": 0, "path": "", "notes": ["A2", "B1", "B3", "C1", "C3", "D2", "D4", "E1", "E3", "F2", "F4", "G1", "G3"]}],
    "clarinet": [{"minVelocity": 0, "path": "", "notes": ["As2", "As3", "As4", "D2", "D3", "D4", "D5", "F2", "F3", "F4", "Fs5"]}],
    "marimba": [{"minVelocity": 0, "path": "", "notes": ["B2", "B4", "C2", "C4", "C6", "F1", "F3", "F5", "G2", "G4"]}],
    "piccolo": [{"minVelocity": 0, "path": "", "notes": ["C5", "C6", "G4", "G5", "G6"]}],
    "solo-violin": [{"minVelocity": 0, "path": "", "notes": ["A3", "A4", "A5", "A6", "C4", "C5", "C6", "C7", "E4", "E5", "E6", "G3", "G4", "G5", "G6"]}],
    "transverse-flute": [{"minVelocity": 0, "path": "", "notes": ["A3", "A4", "A5", "C3", "C4", "C5", "C6", "E3", "E4", "E5"]}],
    "trumpet": [{"minVelocity": 0, "path": "", "notes": ["A2", "A4", "As3", "C3", "C5", "D4", "Ds3", "F2", "F4", "G3"]}]
  },
  "Versilian": {
    "folk-harp": [{"minVelocity": 0, "path": "", "notes": ["C1", "C2", "C3", "C4", "C5", "E1", "E2", "E3", "E4", "E5", "Gs1", "Gs2", "Gs3", "Gs4", "Gs5"]}],
    "kawai-grand-piano": [{"minVelocity": 0, "path": "", "notes": ["A5", "A6", "B4", "C0", "C1", "C2", "C3", "C4", "C7", "Ds5", "Ds6", "E2", "E3", "E4", "Fs0", "Fs1", "Gs2", "Gs3", "Gs4"]}],
    "ocarina": [{"minVelocity": 0, "path": "", "notes": ["A3", "A4", "As4", "B3", "C5", "Cs4", "Cs5", "D4", "E4", "Fs4", "Gs4"]}],
    "tenor-recorder": [{"minVelocity": 0, "path": "", "notes": ["A4", "As3", "C3", "C4", "C5", "D3", "D4", "E3", "E4", "Fs3", "Fs4", "Gs3", "Gs4"]}]
  }
};

export const openSoundBanks = Object.keys(banks);

export const openSoundNames = (bank: string): string[] | undefined =>
    Object.prototype.hasOwnProperty.call(banks, bank) ? Object.keys(banks[bank]) : undefined;

export function openSoundLayers(bank: string, name: string) {
    if (!Object.prototype.hasOwnProperty.call(banks, bank) || !Object.prototype.hasOwnProperty.call(banks[bank], name)) return undefined;
    return banks[bank][name].map(({ minVelocity, path, notes }) => ({
        minVelocity,
        urls: Object.fromEntries(notes.map(note => [note.replace('s', '#'), path + note + '.mp3'])),
    }));
}
