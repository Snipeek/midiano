// Аудио (MP3 и др.) → ноты на клиенте моделью Spotify basic-pitch. TF.js и модель грузятся лениво
// при первом импорте (динамический import + статика из public/basic-pitch), прогресс — колбэком.
import { importTracks, type ImportResult, type ImportedNote } from './domain/song';
import { padIndex } from './drums';

const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|oga|m4a|aac|flac|webm)$/i;
export const isAudioFile = (file: File): boolean => AUDIO_EXTENSIONS.test(file.name) || file.type.startsWith('audio/');

// Модель лежит рядом с приложением (GitHub Pages) — без зависимости от CDN
const MODEL_URL = import.meta.env.BASE_URL + 'basic-pitch/model.json';
const MODEL_SAMPLE_RATE = 22050;

// Пороги транскрипции: тише и короче — шум
const MIN_AMPLITUDE = 0.3;
const MIN_DURATION = 0.1;

/** Что произошло с аудио при распознавании — для диагностики «почему мало нот». */
export type TranscribeStats = {
    seconds: number;      // сколько секунд звука декодировано
    raw: number;          // событий выдала модель
    kept: number;         // прошло фильтры
    quiet: number;        // отброшено как тихие
    short: number;        // отброшено как короткие
    maxAmp: number; medianAmp: number; // громкость событий модели
    lastEnd: number;      // конец последнего события, с
};
const median = (a: number[]): number => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

type Engine = { bp: import('@spotify/basic-pitch').BasicPitch; outputToNotesPoly: typeof import('@spotify/basic-pitch').outputToNotesPoly; noteFramesToTime: typeof import('@spotify/basic-pitch').noteFramesToTime };
let engine: Promise<Engine> | null = null;
const getEngine = (): Promise<Engine> => engine ??= (async () => {
    const { BasicPitch, outputToNotesPoly, noteFramesToTime } = await import('@spotify/basic-pitch');
    return { bp: new BasicPitch(MODEL_URL), outputToNotesPoly, noteFramesToTime };
})();

type Mp4Box = { type: string; payload: number; end: number };

function* mp4Boxes(view: DataView, start: number, end: number): Generator<Mp4Box> {
    while (start + 8 <= end) {
        let size = view.getUint32(start);
        let header = 8;
        if (size === 1) {
            header = 16;
            if (start + header > end) return;
            size = Number(view.getBigUint64(start + 8));
        } else if (size === 0) {
            size = end - start;
        }
        if (size < header || size > end - start) return;
        const type = String.fromCharCode(...new Uint8Array(view.buffer, start + 4, 4));
        yield { type, payload: start + header, end: start + size };
        start += size;
    }
}

function mp4HasVideoWithoutAudio(bytes: ArrayBuffer): boolean {
    const view = new DataView(bytes);
    const movie = [...mp4Boxes(view, 0, view.byteLength)].find(box => box.type === 'moov');
    if (!movie) return false;

    let hasVideo = false;
    for (const track of mp4Boxes(view, movie.payload, movie.end)) {
        if (track.type !== 'trak') continue;
        const media = [...mp4Boxes(view, track.payload, track.end)].find(box => box.type === 'mdia');
        const handler = media && [...mp4Boxes(view, media.payload, media.end)].find(box => box.type === 'hdlr');
        // Незнакомый или повреждённый трек оставляем на проверку браузеру.
        if (!handler || handler.payload + 12 > handler.end) return false;
        const kind = view.getUint32(handler.payload + 8);
        if (kind === 0x736f756e) return false; // soun
        if (kind === 0x76696465) hasVideo = true; // vide
    }
    return hasVideo;
}

/** Декодировать байты в моно 22050 Гц — то, что ждёт модель. */
export async function decodeMono22050(bytes: ArrayBuffer): Promise<Float32Array> {
    const Ctor = window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    const ctx = new Ctor(1, 1, MODEL_SAMPLE_RATE);
    let buf: AudioBuffer;
    try {
        buf = await new Promise<AudioBuffer>((resolve, reject) => {
            ctx.decodeAudioData(bytes, resolve, reject); // callback-форма: старый Safari не возвращает Promise
        });
    } catch {
        throw new Error('браузер не смог декодировать звук из файла (например, MKV/AVI или редкий кодек) — конвертируйте в MP3 или WAV');
    }
    const len = buf.length, out = new Float32Array(len);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) out[i] += d[i] / buf.numberOfChannels; }
    return out;
}

/** Распознать мелодию из аудиофайла. bpm задаётся текущим темпом приложения — в ауди темпа нет. onStats — диагностика распознавания. */
export async function transcribeAudio(file: File, bpm: number, onProgress: (percent: number) => void, onStats?: (s: TranscribeStats) => void): Promise<ImportResult> {
    const bytes = await file.arrayBuffer();
    if (mp4HasVideoWithoutAudio(bytes)) throw new Error('в видео нет звуковой дорожки');
    const { bp, outputToNotesPoly, noteFramesToTime } = await getEngine();
    onProgress(0.02);
    const mono = await decodeMono22050(bytes);
    // evaluateModel вызывает колбэк на каждое 2-секундное окно (inference.js:81-99), а не один раз в конце.
    // Ноты строим один раз по всей длине после завершения цикла — иначе останутся только первые 2 секунды.
    const allFrames: number[][] = [], allOnsets: number[][] = [];
    await bp.evaluateModel(mono, (frames, onsets) => { for (const f of frames) allFrames.push(f); for (const o of onsets) allOnsets.push(o); }, onProgress);
    const events = noteFramesToTime(outputToNotesPoly(allFrames, allOnsets, 0.5, 0.3, 5));
    const loud = events.filter(e => e.amplitude >= MIN_AMPLITUDE);
    const kept = loud.filter(e => e.durationSeconds >= MIN_DURATION);
    const stats: TranscribeStats = {
        seconds: mono.length / MODEL_SAMPLE_RATE, raw: events.length, kept: kept.length,
        quiet: events.length - loud.length, short: loud.length - kept.length,
        maxAmp: events.length ? Math.max(...events.map(e => e.amplitude)) : 0,
        medianAmp: median(events.map(e => e.amplitude)),
        lastEnd: events.length ? Math.max(...events.map(e => e.startTimeSeconds + e.durationSeconds)) : 0,
    };
    console.info('[импорт аудио]', file.name, stats);
    onStats?.(stats);
    const notes: ImportedNote[] = kept.map(e => ({ midi: e.pitchMidi, time: e.startTimeSeconds, duration: e.durationSeconds, velocity: Math.min(1, e.amplitude) }));
    return importTracks(file.name, [{ name: 'Распознано', channel: 0, percussion: false, notes }], bpm, padIndex, 'audio');
}
