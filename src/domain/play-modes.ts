import { beatSeconds } from './tempo';

export const CHORDS = {
    off: [0],
    major: [0, 4, 7],
    minor: [0, 3, 7],
    sus2: [0, 2, 7],
    sus4: [0, 5, 7],
    seventh: [0, 4, 7, 10],
    major7: [0, 4, 7, 11],
    minor7: [0, 3, 7, 10],
} as const;

export const SCALES = {
    off: [],
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    majorPentatonic: [0, 2, 4, 7, 9],
    minorPentatonic: [0, 3, 5, 7, 10],
} as const;

export const ARP_ORDERS = ['off', 'up', 'down', 'upDown'] as const;

export type PlayModes = {
    chord: keyof typeof CHORDS;
    scale: keyof typeof SCALES;
    root: number;
    arp: typeof ARP_ORDERS[number];
    division: number;
};

export const playModes: PlayModes = { chord: 'off', scale: 'off', root: 0, arp: 'off', division: 8 };

type PlayedNote = { midi: number; source: string; velocity: number };
type Press = { notes: number[]; velocity: number; arpeggiate: boolean };

function inScale(midi: number, { scale, root }: PlayModes): number {
    const steps: readonly number[] = SCALES[scale];
    if (!steps.length) return midi;
    const allowed = (note: number): boolean => note >= 0 && note <= 127 && steps.includes((note - root + 12) % 12);
    for (let distance = 0; ; distance++) {
        if (allowed(midi + distance)) return midi + distance;
        if (allowed(midi - distance)) return midi - distance;
    }
}

export function createPlayModes(
    settings: PlayModes,
    bpm: () => number,
    attack: (note: PlayedNote, arpeggiated: boolean) => void,
    release: (note: PlayedNote, arpeggiated: boolean) => void,
) {
    const held = new Map<string, Map<number, Press>>();
    let advance: ReturnType<typeof setTimeout> | undefined;
    let gate: ReturnType<typeof setTimeout> | undefined;
    let sounding: PlayedNote | undefined;
    let step = 0;

    function arpNotes(): PlayedNote[] {
        const unique = new Map<number, PlayedNote>();
        for (const [source, keys] of held) {
            for (const { notes, velocity, arpeggiate } of keys.values()) {
                if (!arpeggiate) continue;
                for (const midi of notes) {
                    if (!unique.has(midi)) unique.set(midi, { midi, source, velocity });
                }
            }
        }
        return [...unique.values()].sort((a, b) => a.midi - b.midi);
    }

    function endStep(): void {
        clearTimeout(gate);
        if (sounding) release(sounding, true);
        sounding = undefined;
    }

    function stopArp(): void {
        clearTimeout(advance);
        advance = undefined;
        step = 0;
        endStep();
    }

    function nextStep(): void {
        const notes = arpNotes();
        if (!notes.length) { stopArp(); return; }
        endStep();
        if (settings.arp === 'down') notes.reverse();
        if (settings.arp === 'upDown') notes.push(...notes.slice(1, -1).reverse());
        sounding = notes[step++ % notes.length];
        const interval = beatSeconds(bpm()) * 4000 / settings.division;
        advance = setTimeout(nextStep, interval);
        gate = setTimeout(endStep, interval * 0.7);
        attack(sounding, true);
    }

    function press(source: string, midi: number, velocity: number, bypass: boolean): void {
        const keys = held.get(source) ?? new Map<number, Press>();
        if (keys.has(midi)) return;
        held.set(source, keys);
        const notes = bypass ? [midi] : [...new Set(CHORDS[settings.chord]
            .map(offset => midi + offset)
            .filter(note => note <= 127)
            .map(note => inScale(note, settings)))];
        const arpeggiate = !bypass && settings.arp !== 'off';
        const previous = [...keys.values()];
        keys.set(midi, { notes, velocity, arpeggiate });
        if (arpeggiate) {
            if (advance === undefined) nextStep();
            return;
        }
        for (const note of notes) {
            if (!previous.some(key => !key.arpeggiate && key.notes.includes(note))) {
                attack({ midi: note, source, velocity }, false);
            }
        }
    }

    function lift(source: string, midi: number): boolean {
        const keys = held.get(source);
        const input = keys?.get(midi);
        if (!keys || !input) return false;
        keys.delete(midi);
        if (!keys.size) held.delete(source);
        if (input.arpeggiate) {
            if (!arpNotes().length) stopArp();
            else if (sounding?.source === source) {
                const note = sounding.midi;
                if (![...keys.values()].some(key => key.arpeggiate && key.notes.includes(note))) endStep();
            }
        } else {
            for (const note of input.notes) {
                if (![...keys.values()].some(key => !key.arpeggiate && key.notes.includes(note))) {
                    release({ midi: note, source, velocity: input.velocity }, false);
                }
            }
        }
        return true;
    }

    function clearSource(source: string): void {
        const keys = held.get(source);
        if (keys) for (const midi of keys.keys()) lift(source, midi);
    }

    function clear(): void {
        stopArp();
        for (const source of held.keys()) clearSource(source);
    }

    return { press, lift, clearSource, clear };
}
