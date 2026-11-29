// Единый источник констант и формул темпа (BPM).
// Используется лупером, дорожками, рулоном и топ-баром — вместо своих `60 / bpm * 4` и литерала 90 в каждом модуле.

export const BPM_MIN = 40;
export const BPM_MAX = 500;
export const BPM_DEFAULT = 90;

/** Длительность одной четверти при данном темпе, секунды. */
export const beatSeconds = (bpm: number): number => 60 / bpm;

/** Длительность одного такта 4/4 при данном темпе, секунды. */
export const barSeconds = (bpm: number): number => beatSeconds(bpm) * 4;

/** Ограничить темп диапазоном BPM_MIN..BPM_MAX и округлить до целого. */
export const clampBpm = (bpm: number): number => Math.round(Math.min(BPM_MAX, Math.max(BPM_MIN, bpm)));
