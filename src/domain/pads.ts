// Пэды барабанов: один источник количества, подписей и цвета.
// Порядок здесь = порядок пэдов в drums.ts (PADS), ключей в keys.ts (KEY_DRUMS) и клеток дорожки в planes.ts.

export const PAD_LABELS = ['kick', 'snare', 'hat', 'clap', 'tom1', 'tom2', 'hat+', 'crash'] as const;

export const PAD_COUNT: number = PAD_LABELS.length;

export const padLabel = (pad: number): string => PAD_LABELS[pad] ?? String(pad);

/** Цвет пэда: оттенок = pad * 45° (8 пэдов → равномерно по кругу). Насыщенность/светлота — по контексту. */
export const padColor = (pad: number, alpha = 0.9, saturation = 70, lightness = 65): string =>
    `hsla(${pad * 45}, ${saturation}%, ${lightness}%, ${alpha})`;
