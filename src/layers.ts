// Панель «Дорожки» слева — сами лупы, как список чатов: новые сверху, можно группировать,
// действия — через контекстное меню по правой кнопке.
// «＋ Добавить» создаёт пустой слой и делает его активным; тогда в верхней капсуле появляется ● —
// она начинает и останавливает запись. Сброс активного слоя — только через API (resetActive), кнопки в панели нет.
// В строке лупа — мини-полоса лупа: цветные удары по пэдам, бегунок, при записи — красная.
// Управление лупером (громкость / квантование / обрезка) живёт здесь же.
import { loop, loopConfig, loopSnapshot, loopSelect, loopPlay, loopStop, loopClear, loopToggle, loopPhase, onLoopChange } from './loop';
import { start, context } from 'tone';
import { Panel, Button, Stack } from './ui';
import { createContextMenu } from './components/context-menu';
import { createTrackRow } from './components/track-row';
import { createAiChat } from './ai-chat';
import { barSeconds, beatSeconds, BPM_DEFAULT } from './domain/tempo';
import { padColor } from './domain/pads';
import { hitsFromBeats, snapshotToSpec, type Hit, type LoopSpec } from './domain/hit';
import { readSetting, writeSetting } from './domain/settings';
import { songs, songById, addSong, removeSong, renameSong, onSongsChange, updateSongNotes } from './songs';
import { practice, practiceStart, practiceStop, onPracticeChange } from './practice';
import { createImportModal, type ImportHandler } from './import-modal';
import { parseMidiFile } from './midi-import';
import { transcribeAudio, type TranscribeStats } from './audio-import';
import { filterMelody, songDuration } from './domain/song';

/** Сохранённый слой: луп в секундах (offset от начала), как в лупере. */
export type Layer = {
    id: number;
    name: string;
    group?: string | null;
    hits: Hit[];
    length: number; // с
    bpm: number;
    nameManual?: boolean; // имя, данное человеком — ИИ его не трогает
};

export type LayersHooks = { setBpm?: (bpm: number) => void };

const KEY = 'midiano-layers:v1';
const GKEY = 'midiano-layers:collapsed';
const readAll = (): Layer[] => { const v = readSetting<unknown>(KEY); return Array.isArray(v) ? v as Layer[] : []; };
const writeAll = (v: Layer[]): void => writeSetting(KEY, v);

let items: Layer[] = readAll();
let activeId: number | null = null;
let collapsed = new Set<string>(readSetting<string[]>(GKEY) ?? []);
const saveCollapsed = (): void => writeSetting(GKEY, [...collapsed]);
const groups = (): string[] => [...new Set(items.map(i => i.group).filter((g): g is string => !!g))];
const newLayer = (bpm: number): Layer => ({ id: Date.now(), name: `Луп ${items.length + 1}`, group: null, hits: [], length: 0, bpm });

const el = (tag: string, cls?: string, text?: string | null): HTMLElement => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// Встроенное редактирование текста (переименование, название новой группы)
const inlineEdit = (span: HTMLElement, initial: string, placeholder: string, onCommit: (v: string) => void): void => {
    const input = el('input', 'ui-layer-input') as HTMLInputElement;
    input.value = initial; input.placeholder = placeholder; input.setAttribute('aria-label', placeholder);
    span.replaceWith(input); input.focus(); input.select();
    let done = false;
    const finish = (commit: boolean) => {
        if (done) return; done = true;
        const v = input.value.trim();
        if (commit && v) onCommit(v);
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
};

// Спокойная читаемость: нейтральная дорожка (акцент/красный — только у активного и записи), сетка
// четвертей, приглушённые цвета пэдов, скруглённые удары с отступом от краёв — иначе «радужный забор».
const drawBar = (cv: HTMLCanvasElement, hits: Hit[], length: number, bpm: number, active: boolean, now: number): void => {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(10, cv.clientWidth), hgt = 20;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hgt * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr); }
    const ctx = cv.getContext('2d') as CanvasRenderingContext2D;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const rec = active && loop.state === 'rec';
    const has = length || hits.length;
    // «Квадрат» лупа: скруглённая дорожка с рамкой, удары внутри с отступом (паддинг).
    // Активный слой — светлее, запись — красная. Внешнего контейнера у списка нет — рамки не дублируются.
    ctx.fillStyle = rec ? 'rgba(255, 80, 80, 0.10)' : active ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.04)';
    ctx.beginPath(); ctx.roundRect(0, 2, w, hgt - 4, 6); ctx.fill();
    if (rec) { // мигающая точка записи
        ctx.fillStyle = `rgba(255, 60, 60, ${(0.5 + 0.5 * Math.sin(now / 120)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(6, hgt / 2, 3, 0, Math.PI * 2); ctx.fill();
    }
    if (!has) return;
    const len = length || barSeconds(bpm || BPM_DEFAULT);
    // Сетка четвертей: слабые линии внутри дорожки — по ним читается ритм
    const q = beatSeconds(bpm || BPM_DEFAULT);
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    for (let t = q; t < len - 0.01; t += q) ctx.fillRect(Math.round((t / len) * w) - 0.5, 6, 1, hgt - 12);
    // Удары: приглушённый цвет пэда, скруглённые, не касаются краёв дорожки
    for (const hit of hits) {
        const x = Math.min(w - 2, Math.max(2, (hit.offset / len) * w));
        ctx.fillStyle = padColor(hit.pad, 0.82, 30, 71);
        ctx.beginPath(); ctx.roundRect(x - 1.5, 5, 3, hgt - 10, 1.5); ctx.fill();
    }
    if (active) {
        const phase = loopPhase();
        if (phase && phase.active) { ctx.fillStyle = '#fff'; ctx.fillRect(phase.progress * w - 1, 1, 2, hgt - 2); }
    }
};

export type LayersPanel = {
    resetActive: () => void;
    render: () => void;
    record: { get: () => { visible: boolean; recording: boolean }; toggle: () => Promise<void> };
};

export function createLayersPanel(buildControls?: (root: HTMLElement) => void, hooks: LayersHooks = {}): LayersPanel {
    const panel = Panel('Дорожки');
    const { body, header } = panel;
    const contextMenu = createContextMenu();

    const activeItem = (): Layer | null => items.find(i => i.id === activeId) || null;

    // Включение лупа = загрузить его в лупер и принять его темм как общий (метроном + лупер).
    // Единая точка изменения темпа живёт в gui.ts (applyTempo) — сюда приходит хуком.
    const activate = (it: Layer): void => {
        activeId = it.id;
        loopSelect(it);
        hooks.setBpm?.(it.bpm || BPM_DEFAULT);
    };

    // ---- Кнопки: «＋ Добавить» (новый пустой активный слой) и сброс ----
    // Самой записи здесь нет: она идёт кнопкой ● в верхней капсуле (хук record ниже)
    const addLayer = (): void => {
        const it = newLayer(loopConfig.bpm);
        items = [it, ...items]; activeId = it.id;
        writeAll(items);
        loopClear();
        loopSelect(it); // пустой и активный: ждёт ● в верхней панели
    };
    const resetActive = (): void => {
        const it = activeItem();
        loopClear();
        if (it) { it.hits = []; it.length = 0; writeAll(items); }
        render();
    };
    // Луп от ИИ (в четвертях) → сохранённые удары слоя (offset в секундах). Звук включаем сами —
    // диалог могли открыть без клика по странице, loopPlay без running-контекста молча выходит
    const playAiLoop = async (it: Layer): Promise<void> => {
        await start();
        activate(it);
        loopPlay();
        render();
    };
    // Имя автоматическое («Луп N» или пустое) и не переписанное человеком — ИИ заменяет его названием стиля
    const autoName = (it: Layer): boolean => !it.nameManual && (!it.name || /^Луп \d+$/.test(it.name));
    const applyAiLoop = async (it: Layer, spec: LoopSpec): Promise<void> => {
        if (spec.name && autoName(it)) { it.name = spec.name; chat.setName(it.name); }
        it.bpm = spec.bpm;
        it.hits = hitsFromBeats(spec.hits, spec.bpm);
        it.length = spec.bars * barSeconds(spec.bpm);
        writeAll(items);
        await playAiLoop(it);
    };

    const btns = el('div', 'ui-layer-btns');
    btns.append(Button('＋ Добавить', addLayer).el);

    // ---- Импорт: одна кнопка → модалка (выбор файла или drag-and-drop); тип определяется автоматически ----
    const importStatus = el('div', 'ui-layers-empty ui-layers-empty-sm'); importStatus.hidden = true;
    let statusTimer = 0;
    const showStatus = (text: string): void => {
        importStatus.textContent = text; importStatus.hidden = false;
        clearTimeout(statusTimer); statusTimer = window.setTimeout(() => { importStatus.hidden = true; }, 8000);
    };
    // MIDI: мелодические дорожки → песня, канал ударных → слой. Возвращает текст результата
    const importMidi = async (file: File): Promise<string> => {
        try {
            const r = await parseMidiFile(file);
            if (r.drumHits.length) {
                const bars = Math.max(1, Math.ceil((r.drumHits[r.drumHits.length - 1].offset + 0.01) / barSeconds(r.bpm)));
                items = [{ id: Date.now(), name: `${file.name.replace(/\.[^.]+$/, '')} · барабаны`, hits: r.drumHits, length: bars * barSeconds(r.bpm), bpm: r.bpm, nameManual: true }, ...items];
                writeAll(items);
            }
            if (r.song) {
                if (!addSong(r.song)) showStatus('Песня не поместилась в хранилище (приватный режим или квота)');
                else hooks.setBpm?.(r.song.bpm);
            }
            const parts = [];
            if (r.song) parts.push(`${r.song.notes.length} нот`);
            if (r.drumHits.length) parts.push(`${r.drumHits.length} ударов в слой`);
            const text = `Импортировано: ${parts.join(', ') || 'нот не найдено'}${r.skipped ? ` · пропущено ${r.skipped}` : ''} · ${r.bpm} BPM`;
            showStatus(text);
            render();
            return text;
        } catch (e) {
            console.warn('MIDI: не удалось разобрать файл', e);
            throw new Error(`не удалось разобрать MIDI: ${(e as Error)?.message || e}`);
        }
    };

    // Аудио и видео (MP3, WAV, M4A, MP4, MOV…): звук из файла расшифровывается моделью basic-pitch на клиенте.
    // TF.js и модель грузятся при первом импорте. Темп песни = текущий BPM приложения.
    const importAudio = async (file: File, onProgress: (text: string) => void): Promise<string> => {
        onProgress('Загрузка модели распознавания… (первый раз ~2 МБ)');
        let st: TranscribeStats | undefined;
        const r = await transcribeAudio(file, loopConfig.bpm, (p) => onProgress(`Распознавание: ${Math.round(p * 100)}%`), (s) => { st = s; });
        if (!r.song) throw new Error('мелодия не распознана — попробуйте запись без ударных и баса');
        if (!addSong(r.song)) throw new Error('песня не поместилась в хранилище (приватный режим или квота)');
        const diag = st ? ` · звук ${Math.round(st.seconds)} с: событий ${st.raw}, тихих ${st.quiet}, коротких ${st.short}; громкость макс ${st.maxAmp.toFixed(2)}, медиана ${st.medianAmp.toFixed(2)}` : '';
        return `Распознано: ${r.song.notes.length} нот${r.skipped ? ` · пропущено ${r.skipped}` : ''}${diag}. Для полного микса — «Только верхний голос» в меню песни`;
    };
    const importAny: ImportHandler = async (file, kind, onProgress): Promise<string> => {
        clearTimeout(statusTimer);
        if (kind === 'midi') return importMidi(file);
        if (kind === 'audio' || kind === 'video') { const t = await importAudio(file, onProgress); showStatus(t); render(); return t; }
        // Неизвестный тип: пробуем как MIDI, затем как звук
        onProgress('неизвестный тип — пробую как MIDI…');
        try { return await importMidi(file); } catch { /* не MIDI */ }
        onProgress('пробую как звук…');
        const t = await importAudio(file, onProgress); showStatus(t); render(); return t;
    };
    const importModal = createImportModal(importAny);
    document.body.append(importModal.el);
    const importBtn = Button('', () => importModal.open());
    importBtn.el.classList.add('ui-layer-import');
    importBtn.el.setAttribute('aria-label', 'Импорт');
    importBtn.el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
        stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3v11m-4-4 4 4 4-4M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14"/>
    </svg>`;
    importBtn.el.title = 'Импорт: MIDI, MP3, MP4, WAV — файл можно перетащить в окно; тип определится сам';
    btns.append(importBtn.el);

    // Хук кнопки ● в верхней капсуле: видна, только когда есть активный слой;
    // клик — начать запись (пустой слой — с нуля, непустый — овердаб поверх игры) или остановить
    const record = {
        get: () => ({ visible: !!activeItem(), recording: loop.state === 'rec' && !!activeItem() }),
        toggle: async (): Promise<void> => {
            if (!activeItem()) return;
            if (loop.state === 'idle' && loop.hits.length) loopPlay();
            // loopToggle молча выходит, если аудиоконтекст не запущен — запускаем его сами
            if (context.state !== 'running') { try { await start(); } catch (e) { console.warn('Луп: не удалось запустить звук', e); } }
            loopToggle(); // idle/play → запись; rec → стоп (луп сохраняется и играет)
        },
    };

    // ---- Настройки лупера: gui.ts передаёт строителя, они уходят в панель «Настройки лупа» ----
    const controls = el('div', 'ui-loop-controls');
    if (buildControls) buildControls(controls);

    const list = el('div', 'ui-layers');

    // ---- Синхронизация с лупером ----
    // Удары приходят в лупер напрямую; при смене состояния переносим их в активный луп.
    // Первый удар без активного лупа — создаём его автоматически.
    const sync = (): void => {
        if (loop.state === 'rec' && !activeItem()) {
            const it = newLayer(loop.bpm || BPM_DEFAULT);
            items = [it, ...items]; activeId = it.id;
        }
        const it = activeItem();
        if (it && (loop.hits.length || loop.state === 'idle')) { Object.assign(it, loopSnapshot()); writeAll(items); }
        render();
    };
    onLoopChange(sync);

    // ---- Контекстное меню строки ----
    const openLoopMenu = (layer: Layer, x: number, y: number): void => {
        contextMenu.open(x, y, [
            {
                label: '✎  Переименовать',
                run: () => {
                    const name = list.querySelector<HTMLElement>(`[data-id="${layer.id}"] .ui-layer-name`);
                    if (name) inlineEdit(name, layer.name, 'Название', (value) => {
                        layer.name = value;
                        layer.nameManual = true;
                        writeAll(items);
                        render();
                    });
                },
            },
            'separator',
            ...(layer.group ? [{
                label: '↩  Убрать из группы',
                run: () => { delete layer.group; writeAll(items); render(); },
            }] : []),
            ...groups().filter(group => group !== layer.group).map(group => ({
                label: '▸  В группу «' + group + '»',
                run: () => moveToGroup(layer, group),
            })),
            {
                label: '＋  В новую группу…',
                run: () => {
                    const tmp = el('div'); tmp.style.position = 'fixed'; tmp.style.left = '-9999px'; document.body.append(tmp);
                    const span = el('span'); tmp.append(span);
                    inlineEdit(span, '', 'Название группы', (value) => { tmp.remove(); moveToGroup(layer, value); });
                },
            },
            'separator',
            {
                label: '✕  Удалить',
                danger: true,
                run: () => {
                    items = items.filter(item => item.id !== layer.id); writeAll(items);
                    if (activeId === layer.id) { activeId = null; loopClear(); }
                    render();
                },
            },
        ]);
    };

    const moveToGroup = (it: Layer, g: string): void => {
        items = [it, ...items.filter(l => l !== it)]; // внутри группы — наверх, «актуальные поднимаются»
        it.group = g; writeAll(items); render();
    };

    const openGroupMenu = (group: string, x: number, y: number): void => {
        contextMenu.open(x, y, [
            {
                label: '✎  Переименовать группу',
                run: () => {
                    const header = [...list.querySelectorAll('.ui-layer-head')].find(
                        element => element.querySelector('.ui-layer-head-name')?.textContent === group,
                    );
                    const name = header?.querySelector<HTMLElement>('.ui-layer-head-name');
                    if (name) inlineEdit(name, group, 'Название группы', (value) => {
                        items.forEach(item => { if (item.group === group) item.group = value; });
                        if (collapsed.has(group)) { collapsed.delete(group); collapsed.add(value); saveCollapsed(); }
                        writeAll(items); render();
                    });
                },
            },
            {
                label: '↩  Распаковать (убрать группу)',
                run: () => {
                    items.forEach(item => { if (item.group === group) delete item.group; });
                    writeAll(items); render();
                },
            },
            {
                label: '✕  Удалить группу и лупы',
                danger: true,
                run: () => {
                    const removed = items.filter(item => item.group === group);
                    items = items.filter(item => item.group !== group); writeAll(items);
                    if (removed.some(item => item.id === activeId)) { activeId = null; loopClear(); }
                    render();
                },
            },
        ], { focusFirst: false });
    };

    // ---- Песни для обучения: ▶ — начать (рулон показывает следующую ноту, продвижение по нажатию), ■ — стоп ----
    type SongItem = ReturnType<typeof songs>[number];
    const drawSongBar = (cv: HTMLCanvasElement, sng: SongItem, active: boolean): void => {
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(10, cv.clientWidth), hgt = 20;
        if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hgt * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr); }
        const c = cv.getContext('2d') as CanvasRenderingContext2D;
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.clearRect(0, 0, w, hgt);
        c.fillStyle = active ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.04)';
        c.beginPath(); c.roundRect(0, 2, w, hgt - 4, 6); c.fill();
        // Мини-пианоролл: нота — прямоугольник (x — время, ширина — длительность, y — высота звука),
        // на миниатюре читаются контур мелодии и позиция обучения.
        const notes = sng.notes;
        if (!notes.length) return;
        const len = Math.max(0.5, songDuration(sng));
        c.fillStyle = 'rgba(255,255,255,0.09)';
        const bar = barSeconds(sng.bpm);
        const gridStep = bar * Math.max(1, Math.ceil((len / bar) / (w / 12)));
        for (let t = gridStep; t < len; t += gridStep) c.fillRect(Math.round((t / len) * w) - 0.5, 5, 1, hgt - 10);
        let lo = Infinity, hi = -Infinity;
        for (const n of notes) { if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; }
        const rows = Math.max(1, hi - lo + 1);
        const inner = hgt - 8; // отступ 4 px сверху и снизу
        const rowH = Math.max(1, Math.min(3, inner / rows));
        const yOf = (m: number): number => 4 + (hi - m) / rows * (inner - rowH);
        c.fillStyle = active ? 'rgba(174,190,250,.55)' : 'rgba(156,170,205,.38)';
        for (const n of notes) {
            const x = (n.time / len) * w;
            const nw = Math.max(1, (n.duration / len) * w);
            c.beginPath(); c.roundRect(x, yOf(n.midi), Math.min(nw, w - x), rowH, 1); c.fill();
        }
        if (active && practice.song?.id === sng.id) {
            const p = practice.idx < notes.length ? notes[practice.idx].time / len : 1; // головка — по времени, а не по номеру ноты
            c.fillStyle = '#fff'; c.fillRect(p * w - 1, 1, 2, hgt - 2);
        }
    };
    const createSongRow = (song: SongItem): HTMLElement => {
        const active = practice.song?.id === song.id && !practice.finished;
        const togglePractice = async (): Promise<void> => {
            if (active) { practiceStop(); return; }
            try { await start(); } catch (e) { console.warn('Обучение: не удалось запустить звук', e); }
            loopStop();
            hooks.setBpm?.(song.bpm);
            practiceStart(song);
        };
        const description = `${song.bpm} BPM · ${song.notes.length} нот · ${Math.round(songDuration(song))}с`;
        return createTrackRow({
            kind: 'song',
            id: song.id,
            name: song.name,
            title: '▶ — рулон показывает следующую ноту, продвижение по нажатию · правая кнопка — меню',
            active,
            marker: el('span', 'ui-song-tag', '♪'),
            metadata: { short: description, full: description },
            showStopIcon: active,
            playbackLabel: active ? 'Остановить' : 'Играть по нотам',
            onPlayback: togglePractice,
            onActivate: togglePractice,
            onContextMenu: (x, y) => openSongMenu(song, x, y),
        });
    };

    const openSongMenu = (song: SongItem, x: number, y: number): void => {
        contextMenu.open(x, y, [
            {
                label: '✎  Переименовать',
                run: () => {
                    const name = list.querySelector<HTMLElement>(`[data-song="${song.id}"] .ui-layer-name`);
                    if (name) inlineEdit(name, song.name, 'Название песни', (value) => renameSong(song.id, value));
                },
            },
            {
                label: '↻  Обучать заново',
                run: async () => {
                    try { await start(); } catch { /* звук включится по первому клику */ }
                    practiceStop();
                    practiceStart(songById(song.id) ?? song);
                },
            },
            {
                label: '♪  Только верхний голос',
                run: () => {
                    const before = song.notes.length, after = filterMelody(song.notes);
                    if (after.length === before) { showStatus(`«${song.name}»: верхний голос уже единственный`); return; }
                    if (practice.song?.id === song.id) practiceStop();
                    if (!updateSongNotes(song.id, after)) showStatus('Не сохранилось: хранилище переполнено');
                    else showStatus(`«${song.name}»: оставлен верхний голос — ${before} → ${after.length} нот. Отменить нельзя: импортируйте файл заново`);
                },
            },
            {
                label: '✕  Удалить',
                danger: true,
                run: () => { if (practice.song?.id === song.id) practiceStop(); removeSong(song.id); },
            },
        ]);
    };
    onSongsChange(() => render());
    // Строка песни перерисовывается на старт/стоп/завершение; прогресс внутри обучения — живая дорожка и HUD
    let lastPracticeKey = '';
    onPracticeChange(() => { const k = `${practice.song?.id ?? ''}|${practice.finished}`; if (k !== lastPracticeKey) { lastPracticeKey = k; render(); } });

    // Короткая мета: название лупа важнее
    const meta = (it: Layer): { short: string; full: string } => {
        const bpm = it.bpm || BPM_DEFAULT;
        const bars = Math.max(1, Math.round((it.length || barSeconds(bpm)) / barSeconds(bpm)));
        return { short: `${bpm} BPM · ${bars}т · ${it.hits.length}у`, full: `${bpm} BPM · ${bars} такт · ${it.hits.length} ударов` };
    };

    const createLoopRow = (layer: Layer): HTMLElement => {
        const active = layer.id === activeId;
        const playing = active && loop.state === 'play';
        const recording = active && loop.state === 'rec';
        const select = () => { if (active) return; activate(layer); render(); };
        const row = createTrackRow({
            kind: 'loop',
            id: layer.id,
            name: layer.name,
            title: 'Клик — выбрать луп · ▶/■ — запустить/остановить · правая кнопка — меню',
            active,
            marker: el('i', 'ui-layer-dot' + (recording ? ' ui-layer-dot-rec' : '')),
            metadata: meta(layer),
            showStopIcon: playing || recording,
            playbackLabel: playing ? 'Остановить' : 'Воспроизвести',
            onPlayback: () => {
                if (recording || playing) { loopStop(); return; }
                // Выбор и подсветка синхронизируются даже когда звук ещё не включён.
                if (!active) activate(layer);
                render();
                loopPlay();
            },
            onActivate: select,
            onContextMenu: (x, y) => openLoopMenu(layer, x, y),
        });
        // Двойной клик открывает чат для выбранного лупа.
        row.addEventListener('dblclick', (event) => {
            if ((event.target as HTMLElement).closest('input, button')) return;
            select();
            chat.open({
                id: layer.id,
                name: layer.name || 'Без названия',
                loop: (): LoopSpec | null => {
                    const current = items.find(item => item.id === layer.id);
                    if (!current || !current.hits?.length) return null;
                    return snapshotToSpec({ hits: current.hits, length: current.length, bpm: layer.bpm || BPM_DEFAULT });
                },
            }, (spec) => applyAiLoop(layer, spec));
        });
        return row;
    };

    const section = (title: string | null, arr: Layer[]): void => {
        if (title) {
            const isClosed = collapsed.has(title);
            const head = el('div', 'ui-layer-head' + (isClosed ? ' ui-layer-head-closed' : ''));
            head.setAttribute('role', 'button'); head.tabIndex = 0;
            head.append(el('i', 'ui-layer-chev'), el('span', 'ui-layer-head-name', title), el('span', 'ui-layer-head-count', String(arr.length)));
            const toggle = () => { isClosed ? collapsed.delete(title) : collapsed.add(title); saveCollapsed(); render(); };
            head.addEventListener('click', toggle);
            head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
            head.addEventListener('contextmenu', (e) => { e.preventDefault(); openGroupMenu(title, e.clientX, e.clientY); });
            list.append(head);
            if (isClosed) return;
        }
        arr.forEach(it => list.append(createLoopRow(it)));
        if (title && !arr.length) list.append(el('div', 'ui-layers-empty ui-layers-empty-sm', 'Пустая группа'));
    };

    // Пустые и неактивные слои прячем: строка остаётся, пока в ней есть удары или она выбрана
    const shown = (i: Layer): boolean => !!i.hits?.length || i.id === activeId;
    const render = (): void => {
        contextMenu.close();
        list.replaceChildren();
        if (!items.length && !songs().length) {
            list.append(el('div', 'ui-layers-empty', 'Пока пусто. Нажмите «＋ Добавить» — в верхней капсуле появится кнопка «Запись». Нажмите её и бейте по пэдам (клавиши Z X C V B N M , .) или играйте нотами. «Импорт» открывает окно: MIDI — точно, MP3/MP4 — мелодия распознаётся прямо в браузере, файл можно просто перетащить туда.'));
            return;
        }
        // В режиме чата — только обсуждаемый слой и актуальный (выбранный/играющий)
        if (chatLayerId !== null) { section(null, items.filter(i => i.id === chatLayerId || i.id === activeId)); return; }
        // Сначала песни для обучения (сверху), затем лупы без группы и группы
        const sg = songs();
        if (sg.length) {
            const head = el('div', 'ui-layer-head'); head.append(el('i', 'ui-layer-chev'), el('span', 'ui-layer-head-name', 'Песни'), el('span', 'ui-layer-head-count', String(sg.length)));
            list.append(head);
            sg.forEach(s2 => list.append(createSongRow(s2)));
        }
        // Сначала «без группы» (актуальные), затем группы; внутри — новые сверху
        section(null, items.filter(i => !i.group && shown(i)));
        groups().forEach(g => section(g, items.filter(i => i.group === g && shown(i))));
        const hidden = items.filter(i => !shown(i)).length;
        if (hidden) list.append(el('div', 'ui-layers-empty ui-layers-empty-sm', `Скрыто пустых: ${hidden}`));
    };

    // Живая отрисовка: активная строка читает лупер напрямую (удары приходят без события),
    // остальные — свои сохранённые данные; счётчик ударов обновляется на лету
    let lastCount = -1;
    const tick = (now: number): void => {
        list.querySelectorAll<HTMLElement>('.ui-layer[data-song]').forEach(r => {
            const sng = songById(Number(r.dataset.song));
            const cv = r.querySelector('canvas');
            if (!sng || !cv) return;
            drawSongBar(cv, sng, practice.song?.id === sng.id);
        });
        list.querySelectorAll<HTMLElement>('.ui-layer').forEach(r => {
            if (r.dataset.song) return;
            const it = items.find(i => i.id === Number(r.dataset.id));
            const cv = r.querySelector('canvas');
            if (!it || !cv) return;
            const active = it.id === activeId;
            // Живая дорожка — только пока лупер действительно работает (запись/воспроизведение);
            // в idle рисуем сохранённые данные слоя, чтобы ничего «чужого» не оставалось на строке
            if (active && loop.state !== 'idle') {
                drawBar(cv, loop.hits, loop.length, loop.bpm, true, now);
                if (loop.hits.length !== lastCount) {
                    lastCount = loop.hits.length;
                    const m = r.querySelector<HTMLElement>('.ui-layer-meta');
                    if (m) { const mm = meta({ ...it, hits: loop.hits, length: loop.length, bpm: loop.bpm || it.bpm }); m.textContent = mm.short; m.title = mm.full; }
                    const dot = r.querySelector('.ui-layer-dot');
                    if (dot) dot.classList.toggle('ui-layer-dot-rec', loop.state === 'rec');
                }
            } else {
                drawBar(cv, it.hits, it.length, it.bpm, false, now);
            }
        });
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    // Режим ИИ-чата живёт в этой же панели: её шапка превращается в «← Назад» + название лупа
    // (заголовок «Дорожки» и ⚙ скрыты), «← Назад» возвращает список; в теле — строки лупов (▶/■ работают) и диалог
    let chatLayerId: number | string | null = null;
    const chat = createAiChat({
        onBack: () => {
            chat.close();
            body.classList.remove('ui-chat-mode');
            panel.el.classList.remove('ui-chat-mode');
            panel.el.style.height = '';
            chatLayerId = null;
            render();
        },
        onOpen: (layerId) => {
            body.classList.add('ui-chat-mode');
            panel.el.classList.add('ui-chat-mode');
            toggleIsland(false);
            // Диалог растёт под содержимое при сохранённой высоте списка.
            panel.el.style.height = 'auto';
            chatLayerId = layerId;
            render();
        },
    });
    body.append(btns, importStatus, list, chat.main);
    render();

    // Настройки лупера (громкость, квантование, обрезка) — «остров» в шапке: клик по ⚙ раскрывает шапку с ними
    const wrap = el('div', 'ui-island-wrap');
    const island = el('div', 'ui-island'); if (buildControls) buildControls(island); wrap.append(island);
    const gear = el('button', 'ui-gear') as HTMLButtonElement; gear.type = 'button'; gear.title = 'Настройки лупа'; gear.setAttribute('aria-label', 'Настройки лупа'); gear.textContent = '⚙';
    const toggleIsland = (force?: boolean): void => { const on = force === undefined ? !wrap.classList.contains('open') : force; wrap.classList.toggle('open', on); panel.el.classList.toggle('island-open', on); gear.classList.toggle('ui-gear-on', on); gear.setAttribute('aria-expanded', String(on)); };
    gear.addEventListener('click', () => toggleIsland());
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleIsland(false); });
    // «Остров» — отдельный блок сразу под шапкой (внутри шапки он наследует её шрифт и обрезается по высоте)
    // Голова чата («← Назад» + название лупа) — в шапке панели: скрыта, пока не открыт чат
    header.append(gear, chat.head);
    header.after(wrap);

    Stack({ side: 'left', minWidth: 160, maxWidth: 480 }, panel);
    return { resetActive, render, record };
}
