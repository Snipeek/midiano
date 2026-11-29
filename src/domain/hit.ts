// Удар барабана и формы лупа — одна модель для лупера (loop.ts), дорожек (layers.ts) и ИИ (ai-chat.ts).
import { barSeconds, beatSeconds } from './tempo';

/** Удар в лупере: offset — секунды от начала лупа. */
export type Hit = { pad: number; offset: number; velocity: number };

/** Содержимое лупа независимо от состояния воспроизведения. */
export type LoopSnapshot = { hits: Hit[]; length: number; bpm: number };

/** Удар в ```loop-блоке ИИ: beat — в четвертях, 0 = начало. */
export type BeatHit = { pad: number; beat: number; velocity: number };

export type LoopSpec = { bpm: number; bars: number; hits: BeatHit[]; name?: string };

export const cloneHits = (hits: Hit[]): Hit[] => hits.map(h => ({ ...h }));

export const toBeat = (offset: number, bpm: number): number => +(offset / beatSeconds(bpm)).toFixed(3);

export const toOffset = (beat: number, bpm: number): number => beat * beatSeconds(bpm);

export const hitsToBeats = (hits: Hit[], bpm: number): BeatHit[] =>
    hits.map(h => ({ pad: h.pad, beat: toBeat(h.offset, bpm), velocity: h.velocity }));

export const hitsFromBeats = (hits: BeatHit[], bpm: number): Hit[] =>
    hits.map(h => ({ pad: h.pad, offset: toOffset(h.beat, bpm), velocity: h.velocity }));

/** Снимок лупа → ```loop-блок для ИИ. Длина берётся целым числом тактов (пустой луп = 1 такт). */
export const snapshotToSpec = (snap: LoopSnapshot, name?: string): LoopSpec => {
    const bar = barSeconds(snap.bpm);
    return {
        bpm: snap.bpm,
        bars: Math.max(1, Math.round((snap.length || bar) / bar)),
        hits: hitsToBeats(snap.hits, snap.bpm),
        ...(name ? { name } : {}),
    };
};
