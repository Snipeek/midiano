import { Destination } from 'tone';
import { setupCameraStream } from './video';
import { metronomeConfig, setMetronome, updateMetronome } from './metronome';
import { drumsConfig, updateDrums, setDrumKit, DRUM_KITS, PADS } from './drums';
import { loopConfig, setLoopBpm, saveLoopConfig } from './loop';
import { createTempoDisplay } from './tempo-display';
import { Panel, Stack, Scrubber, Toggle, Select } from './ui';
import { createEmbeddedTrack } from './embed';
import { createLayersPanel } from './layers';
import { rollConfig, setRollDirection } from './planes';
import { clampBpm } from './domain/tempo';
import { CC_KNOBS } from './domain/midi-map';
import { playModes, type PlayModes } from './domain/play-modes';
import { SEMITONES } from './domain/song';
import { openSoundBanks, openSoundNames } from './domain/open-sounds';
import { embedded, readRawSetting, writeRawSetting, readSetting, writeSetting } from './domain/settings';
import { KEY_RANGES } from './domain/key-range';
import { keyRange, setKeyRange } from './key-range';

/** Состояние инструмента: библиотека и звук — источник правды для списка и URL; padChannel — MIDI-канал пэдов (0 = выкл). */
export type GuiConfig = { lib: string; instrument: string; currentBPM?: number; averageBPM?: number; padChannel?: number };

const db = (v: number): string => v + ' dB';
const TAB_KEY = 'ui-tab:instr';
const CONTROLS_TAB_KEY = 'ui-tab:controls';
// drumsConfig хранит микс пэдов в полях pad0..pad7 — обращение по вычисляемому ключу
const padMix = drumsConfig as unknown as Record<string, number>;

// Общий BPM для топ-бара, MIDI-контроллера, лупера и метронома.
export function applyTempo(bpm: number): void {
    bpm = clampBpm(bpm);
    metronomeConfig.bpm = bpm;
    updateMetronome();
    setLoopBpm(bpm);
}

// Настройки: одна плоская панель своих контролов (src/ui.ts) вместо dat.gui
export const initGui = (
    def: GuiConfig,
    onUpdate: (c: GuiConfig) => void = () => {},
    onPlayModesChange: () => void = () => {},
): GuiConfig => {
    const config = def;

    // Параметры из URL
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has('lib')) config.lib = urlParams.get('lib') ?? config.lib;
    if (urlParams.has('instrument')) config.instrument = urlParams.get('instrument') ?? config.instrument;

    // URL отражает текущую библиотеку и инструмент (без перезагрузки звука)
    function syncUrl(): void {
        const url = new URL(window.location.href);
        url.searchParams.set('lib', config.lib);
        url.searchParams.set('instrument', config.instrument);
        window.history.pushState({}, '', url);
    }

    // Обновление URL и перезагрузка инструмента
    function update(): void {
        syncUrl();
        onUpdate(config);
    }

    // Список инструментов для библиотеки: три попытки с паузой, при отказе — последний успешный
    // список из localStorage; null — когда помочь нечем (панель предлагает «Повторить»)
    const NAMES_CACHE = 'midiano-instruments:v1';
    async function loadInstruments(lib: string): Promise<string[] | null> {
        if (lib === 'Salamander') return ['grand-piano']; // Alexander Holm, CC-BY 3.0
        const openNames = openSoundNames(lib);
        if (openNames) return openNames;
        const url = `https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/gh-pages/${lib}/names.json`;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const names = await response.json();
                if (!Array.isArray(names) || !names.length) throw new Error('names.json пуст');
                writeSetting(NAMES_CACHE + ':' + lib, names);
                return (names as string[]).map(item => item + '-mp3');
            } catch (e) { console.warn('loadInstruments failed', e); await new Promise(r => setTimeout(r, 400 * (attempt + 1))); }
        }
        try {
            const c = readSetting(NAMES_CACHE + ':' + lib);
            if (Array.isArray(c) && c.length) return (c as string[]).map(item => item + '-mp3');
        } catch { /* нет кэша */ }
        return null;
    }

    // Инструмент (звук) — своя «шторка» над Controls
    const instr = Panel('Инструмент');
    const panel = Panel('Управление');
    // Барабаны живут во вкладке «Пэды» панели «Инструмент» — отдельной панели нет
    const ctrl = Panel('Контроллер');
    Stack({ side: 'right' }, instr, panel, ctrl);
    // Контролы лупера живут внутри панели «Дорожки»: передаём строителя, чтобы не плодить панель «Loop»;
    // панель возвращает хук записи — по нему верхняя капсула рисует кнопку ●
    // панели передаём хук темпа: включение лупа принимает его BPM как общий
    const record = embedded ? createEmbeddedTrack(applyTempo) : createLayersPanel(buildLoopControls, { setBpm: applyTempo }).record;

    // Общая громкость всего звука — вертушка (9-й фейдер Arturia, CC 28, крутит её же)
    // Единая точка изменения общей громкости: вертушка «Master», фейдер, CC и топ-бар идут через неё,
    // поэтому все всегда показывают одно значение (объявлена ДО микшера и топ-бара — иначе TDZ)
    let faders: { set: (i: number, v: number) => void } | null = null;
    let knobs: { set: (i: number, v: number) => void } | null = null;
    const setMaster = (v: number): void => { Destination.volume.value = v; faders?.set(8, v); };

    // ---- Инструмент ----
    // Панель «Инструмент» — сама по себе сайдбар, отдельная группа-заголовок внутри не нужна
    const libraries = ['Salamander', 'FatBoy', 'FluidR3_GM', 'MusyngKite', 'Tabla', ...openSoundBanks];
    const casStyle = document.createElement('style');
    casStyle.textContent = `
.cas{display:flex;flex-direction:column;flex:1 1 0;min-height:0;margin:0 -12px} /* в края панели (поля тела 12 px): рамок-в-рамках нет */
.cas-top{display:flex;align-items:center;flex:0 0 auto;padding:6px 12px;border-bottom:1px solid var(--line)}
.cas .ui-sel-search{margin:0;width:100%;min-width:0}
.cas .ui-sel-list{flex:1 1 0;min-height:0;max-height:none;border:0;border-radius:0;background:none;padding:4px 8px}
.cas .ui-sel-opt{display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 8px;border:0;background:none;color:var(--text);font:inherit;text-align:left}
.cas .ui-sel-opt:hover,.cas .ui-sel-opt:focus-visible{background:var(--bg-hover)}
.cas .ui-sel-opt.ui-cur{color:var(--accent);background:var(--accent-soft)}
.cas-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.cas-bank{color:var(--muted);font-size:11px}
`;
    document.head.append(casStyle);
    const el = (tag: string, cls?: string, text?: string | null): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const normalize = (value: string): string => value.toLowerCase().replace(/[_-]+/g, ' ').trim();
    type SoundOption = {
        label: string;
        bank?: string;
        isSelected: () => boolean;
        select: () => void;
    };
    const soundPicker = (
        placeholder: string,
        label: string,
        searchLabel: string,
        normalizeQuery = normalize,
    ) => {
        const box = el('div', 'cas');
        const search = el('input', 'ui-sel-search') as HTMLInputElement;
        search.type = 'search';
        search.placeholder = placeholder;
        search.setAttribute('aria-label', searchLabel);
        const list = el('div', 'ui-sel-list');
        list.setAttribute('role', 'group');
        list.setAttribute('aria-label', label);
        const top = el('div', 'cas-top');
        top.append(search);
        box.append(top, list);

        let options: SoundOption[] = [];
        let status: HTMLElement[] = [];
        const render = (): void => {
            const terms = normalizeQuery(search.value).split(/\s+/).filter(Boolean);
            const rows: HTMLElement[] = [];
            for (const option of options) {
                const searchable = normalize(`${option.label} ${option.bank ?? ''}`);
                if (!terms.every(term => searchable.includes(term))) continue;

                const selected = option.isSelected();
                const row = el('button', 'ui-sel-opt' + (selected ? ' ui-cur' : '')) as HTMLButtonElement;
                row.type = 'button';
                row.setAttribute('aria-pressed', String(selected));
                row.append(el('span', 'cas-name', option.label));
                if (option.bank) row.append(el('span', 'cas-bank', option.bank));
                row.onclick = () => {
                    if (option.isSelected()) return;
                    option.select();
                    const previous = list.querySelector('.ui-cur');
                    previous?.classList.remove('ui-cur');
                    previous?.setAttribute('aria-pressed', 'false');
                    row.classList.add('ui-cur');
                    row.setAttribute('aria-pressed', 'true');
                };
                rows.push(row);
            }
            if (!rows.length && !status.length) rows.push(el('div', 'ui-sel-empty', 'Ничего не найдено'));
            list.replaceChildren(...rows, ...status);
        };
        search.oninput = () => {
            render();
            list.scrollTop = 0;
        };
        box.onkeydown = event => {
            if (event.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
            const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('.ui-sel-opt'));
            const index = rows.findIndex(row => row === event.target);
            if (event.target === search && event.key === 'Enter' && rows.length) {
                rows[0].click();
                event.preventDefault();
            }
            if ((event.target === search || index >= 0) && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                const previous = index < 0 ? rows[rows.length - 1] : rows[index - 1] ?? search;
                const next = event.key === 'ArrowDown' ? rows[index + 1] : previous;
                next?.focus();
                event.preventDefault();
            }
        };
        return {
            box,
            setOptions(nextOptions: SoundOption[], nextStatus: HTMLElement[] = []): void {
                options = nextOptions;
                status = nextStatus;
                render();
            },
        };
    };

    const instruments = soundPicker('Поиск по всем банкам…', 'Инструменты', 'Поиск инструмента по всем банкам',
        query => normalize(query).replace(/рояль|пианино|фортепиано/g, 'piano'));
    const box = instruments.box;
    instr.add(box);
    const catalogs = new Map<string, string[] | null>();

    // Табы в заголовке панели: «Инструмент» | «Пэды». Тело пэдов — вторая секция той же панели.
    casStyle.textContent += `
.ui-tabs{display:flex;gap:4px}
.ui-tab{background:none;border:0;color:var(--muted);font:600 13px -apple-system,Arial,sans-serif;padding:4px 10px;border-radius:8px;cursor:pointer;transition:color 150ms,background 150ms}
.ui-tab:hover{color:var(--text)}
.ui-tab[aria-selected="true"]{background:var(--accent-soft);color:var(--text)}
.ui-tab:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.ui-controls-tabs{flex:1 1 auto;min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:thin}
.ui-controls-tabs .ui-tab{flex:none;white-space:nowrap}
.ui-controls-tab-panel{display:flex;flex-direction:column;gap:var(--space-sm);min-width:0}
.ui-controls-tab-panel[hidden]{display:none}
.cas-pads{display:flex;flex-direction:column;gap:2px;flex:1 1 0;min-height:0}
.cas-pads .cas{min-height:100px}
.cas-pads[hidden]{display:none}
.cas[hidden]{display:none}
`;
    const padsBox = el('div', 'cas-pads'); padsBox.hidden = true; instr.add(padsBox);
    // Клавиатура пользователя: сколько клавиш на физическом MIDI-пианино. Видна в обеих вкладках.
    // Ноты вне диапазона в обучении не требуют нажатия, а на рулоне чужие клавиши приглушены.
    instr.add(Select('Клавиатура', KEY_RANGES.map(r => ({ value: String(r.keys), label: r.label })), String(keyRange.keys), v => setKeyRange(Number(v))).el);
    const tabs = el('div', 'ui-tabs'); tabs.setAttribute('role', 'tablist');
    const tabOf = (name: string, target: HTMLElement): HTMLButtonElement => {
        const t = el('button', 'ui-tab', name) as HTMLButtonElement; t.type = 'button'; t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', 'false');
        t.onclick = () => {
            const showPads = target === padsBox;
            box.hidden = showPads; padsBox.hidden = !showPads;
            for (const b of tabs.children) b.setAttribute('aria-selected', String(b === t));
            writeRawSetting(TAB_KEY, showPads ? 'pads' : 'instr');
        };
        tabs.append(t); return t;
    };
    const tInstr = tabOf('Инструмент', box), tPads = tabOf('Пэды', padsBox);
    instr.header.replaceChildren(tabs);
    const openTab = (): void => { (readRawSetting(TAB_KEY) === 'pads' ? tPads : tInstr).click(); };

    const renderList = (): void => {
        const options = libraries.flatMap(lib => (catalogs.get(lib) ?? []).map(value => ({
            label: normalize(value.replace(/-mp3$/, '')),
            bank: lib,
            isSelected: () => lib === config.lib && value === config.instrument,
            select: () => {
                config.lib = lib;
                config.instrument = value;
                update();
            },
        })));
        const status: HTMLElement[] = [];
        if (catalogs.size < libraries.length) status.push(el('div', 'ui-sel-empty', 'Загружаем банки…'));
        const failed = libraries.filter(lib => catalogs.get(lib) === null);
        if (failed.length) {
            const error = el('div', 'ui-sel-empty', `Не удалось загрузить: ${failed.join(', ')}. `);
            const retry = el('button', 'ui-btn', 'Повторить') as HTMLButtonElement;
            retry.type = 'button';
            retry.onclick = () => loadBanks(failed);
            error.append(retry);
            status.push(error);
        }
        instruments.setOptions(options, status);
    };
    const loadBanks = (banks: string[]): void => {
        for (const lib of banks) catalogs.delete(lib);
        renderList();
        for (const lib of banks) {
            void loadInstruments(lib).then(names => {
                catalogs.set(lib, names);
                if (lib === config.lib && names?.length && !names.includes(config.instrument)) {
                    config.instrument = names[0];
                    update();
                }
                renderList();
            });
        }
    };
    loadBanks(libraries);

    // ---- Loop: контролы лупера (внутри «Дорожек», вызывает createLayersPanel) ----
    // «Записать» → набить бит на пэдах → «Стоп» → бит крутится по кругу
    function buildLoopControls(box: HTMLElement): void {
        // Кнопка записи живёт в «Дорожках» рядом со «↺ Сброс» (создаёт layers.ts)
        // Громкость уже записанного лупа — отдельно от живых ударов по пэдам (удобно при овердабе)
        box.append(Scrubber({ label: 'Громкость лупа', min: -24, max: 24, step: 1, ticks: 0, value: loopConfig.volume, format: db, onChange: (v: number) => { loopConfig.volume = v; saveLoopConfig(); } }).el);
        box.append(Toggle('Квантовать по 16-м', loopConfig.quantize, (v: boolean) => { loopConfig.quantize = v; saveLoopConfig(); }).el);
        box.append(Toggle('Обрезать до ровного конца', loopConfig.trimEnd, (v: boolean) => { loopConfig.trimEnd = v; saveLoopConfig(); }).el);
    }

    // ---- Барабаны: вкладка «Пэды» панели «Инструмент» ----
    if (config.padChannel === undefined) { tPads.hidden = true; tInstr.click(); }
    if (config.padChannel !== undefined) {
        // Контролы строятся API панели (он аппендит в тело), затем переносятся в тело таба
        const kits = soundPicker('Поиск по всем наборам…', 'Наборы барабанов', 'Поиск набора барабанов');
        kits.setOptions(Object.keys(DRUM_KITS).map(kit => ({
            label: kit,
            isSelected: () => drumsConfig.kit === kit,
            select: () => setDrumKit(kit),
        })));
        // Канал MIDI, на котором пэды шлют ноты (1–16), и громкость ударных
        const chScr = instr.scrubber({ label: 'Канал пэдов (0 = выкл)', min: 0, max: 16, step: 1, ticks: 0, value: config.padChannel, onChange: (v: number) => { config.padChannel = v; } });
        const baseScr = instr.scrubber({ label: 'Нота пэда 1 (обычно 36)', min: 0, max: 120, step: 1, ticks: 0, value: drumsConfig.padBase, onChange: (v: number) => { drumsConfig.padBase = v; } });
        const volScr = instr.scrubber({ label: 'Громкость барабанов', min: -24, max: 24, step: 1, ticks: 0, value: drumsConfig.volume, format: db, onChange: () => updateDrums() });
        padsBox.append(kits.box, chScr.el, baseScr.el, volScr.el);
        openTab(); // начальное состояние табов (и восстановление сохранённого) — после того, как тело пэдов собрано
        // Единая точка изменения громкости пэдов: фейдер и CC идут через setPad.
        // Общая громкость — setMaster (объявлена выше, у «Транспорт»). Микшера в панели нет — только фейдеры «Контроллера».
        const setPad = (i: number, v: number): void => { padMix['pad' + i] = v; faders?.set(i, v); };
        window.addEventListener('ui-faders-cc', (e) => { const d = (e as CustomEvent<{ idx: number; db: number }>).detail; d.idx === 8 ? setMaster(d.db) : setPad(d.idx, d.db); });

        // ---- Энкодеры Arturia (9 ручек над фейдерами): зеркало CC из CC_KNOBS ----
        // Железо двигает крутилку, крутилка шлёт то же событие — привязки пока нет (см. domain/midi-map.ts)
        knobs = ctrl.dials(CC_KNOBS.map((_, i) => ({
            label: `E${i + 1}`, min: 0, max: 127, step: 1, value: 0, format: (v: number) => String(v),
            onChange: (v: number) => window.dispatchEvent(new CustomEvent('ui-knobs-cc', { detail: { idx: i, v } })),
        })), { size: 44, cols: 9 });
        window.addEventListener('ui-knobs-cc', (e) => { const d = (e as CustomEvent<{ idx: number; v: number }>).detail; knobs?.set(d.idx, d.v); });

        // ---- Панель «Контроллер»: зеркало 9 фейдеров Arturia ----
        // Без заголовка-дропдауна: подписи под фейдерами и так объясняют, что это
        faders = ctrl.faders([
            ...PADS.map((p, i) => ({ label: p.label, value: padMix['pad' + i], onChange: (v: number) => setPad(i, v) })),
            { label: 'Общая', value: 0, onChange: setMaster },
        ]);
    }

    // Метроном: тогл и его настройки живут в топ-баре (metronomeConfig остаётся источником состояния)
    const metro = {
        get: () => metronomeConfig.on,
        set: (v: boolean) => { metronomeConfig.on = v; setMetronome(v); },
        beats: { get: () => metronomeConfig.beatsPerBar, set: (v: number) => { metronomeConfig.beatsPerBar = v; updateMetronome(); } },
        volume: { get: () => metronomeConfig.volume, set: (v: number) => { metronomeConfig.volume = v; updateMetronome(); } },
    };

    const controlsTabs = el('div', 'ui-tabs ui-controls-tabs');
    controlsTabs.setAttribute('role', 'tablist');
    controlsTabs.setAttribute('aria-label', 'Управление');
    panel.header.replaceChildren(controlsTabs);
    const controlSections = [
        ['play', 'Режимы игры'],
        ['camera', 'Камера и запись'],
        ['display', 'Экран'],
    ].map(([key, label], index) => {
        const tab = el('button', 'ui-tab', label) as HTMLButtonElement;
        tab.type = 'button';
        tab.id = `control-tab-${key}`;
        tab.setAttribute('role', 'tab');
        const content = el('div', 'ui-controls-tab-panel');
        content.id = `control-panel-${key}`;
        content.setAttribute('role', 'tabpanel');
        content.setAttribute('aria-labelledby', tab.id);
        tab.setAttribute('aria-controls', content.id);
        tab.addEventListener('click', () => selectControlsTab(index));
        controlsTabs.append(tab);
        panel.add(content);
        return { key, tab, content };
    });
    function selectControlsTab(index: number): void {
        controlSections.forEach(({ tab, content }, i) => {
            const selected = index === i;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            content.hidden = !selected;
        });
        const { key, tab } = controlSections[index];
        const strip = controlsTabs.getBoundingClientRect();
        const item = tab.getBoundingClientRect();
        if (item.left < strip.left) controlsTabs.scrollLeft += item.left - strip.left;
        else if (item.right > strip.right) controlsTabs.scrollLeft += item.right - strip.right;
        writeRawSetting(CONTROLS_TAB_KEY, key);
    }
    controlsTabs.addEventListener('wheel', event => {
        if (event.ctrlKey || event.deltaX || !event.deltaY) return;
        const before = controlsTabs.scrollLeft;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? controlsTabs.clientWidth : 1;
        controlsTabs.scrollLeft += event.deltaY * unit;
        if (controlsTabs.scrollLeft !== before) event.preventDefault();
    }, { passive: false });
    controlsTabs.addEventListener('keydown', event => {
        const index = controlSections.findIndex(({ tab }) => tab === event.target);
        if (index < 0) return;
        const last = controlSections.length - 1;
        let next: number;
        switch (event.key) {
            case 'ArrowLeft': next = index === 0 ? last : index - 1; break;
            case 'ArrowRight': next = index === last ? 0 : index + 1; break;
            case 'Home': next = 0; break;
            case 'End': next = last; break;
            default: return;
        }
        event.preventDefault();
        selectControlsTab(next);
        controlSections[next].tab.focus({ preventScroll: true });
    });
    const savedControlsTab = readRawSetting(CONTROLS_TAB_KEY);
    selectControlsTab(Math.max(0, controlSections.findIndex(({ key }) => key === savedControlsTab)));
    const [playTab, cameraTab, displayTab] = controlSections.map(({ content }) => content);
    const playSelect = (...args: Parameters<typeof Select>): void => { playTab.append(Select(...args).el); };
    function setPlayMode<K extends keyof PlayModes>(key: K, value: PlayModes[K]): void {
        if (playModes[key] === value) return;
        onPlayModesChange();
        playModes[key] = value;
    }

    playSelect('Chord', [
        { value: 'off', label: 'Chord · Выкл.' },
        { value: 'major', label: 'Мажорный аккорд' },
        { value: 'minor', label: 'Минорный аккорд' },
        'sus2', 'sus4',
        { value: 'seventh', label: '7 · Доминантсептаккорд' },
        { value: 'major7', label: 'maj7 · Большой мажорный' },
        { value: 'minor7', label: 'm7 · Малый минорный' },
    ], playModes.chord, value => setPlayMode('chord', value as PlayModes['chord']));

    playSelect('Scale', [
        { value: 'off', label: 'Scale · Выкл.' },
        { value: 'major', label: 'Мажорная гамма' },
        { value: 'minor', label: 'Натуральный минор' },
        { value: 'dorian', label: 'Дорийский лад' },
        { value: 'majorPentatonic', label: 'Мажорная пентатоника' },
        { value: 'minorPentatonic', label: 'Минорная пентатоника' },
    ], playModes.scale, value => setPlayMode('scale', value as PlayModes['scale']));
    playSelect('Тоника', SEMITONES.map((note, index) => ({
        value: String(index), label: 'Тоника · ' + note,
    })), String(playModes.root), value => setPlayMode('root', Number(value)));

    playSelect('Arp', [
        { value: 'off', label: 'Arp · Выкл.' },
        { value: 'up', label: 'Arp · Вверх' },
        { value: 'down', label: 'Arp · Вниз' },
        { value: 'upDown', label: 'Arp · Вверх и вниз' },
    ], playModes.arp, value => setPlayMode('arp', value as PlayModes['arp']));
    playSelect('Длительность шага Arp', [4, 8, 16, 32].map(division => ({
        value: String(division), label: 'Шаг Arp · 1/' + division,
    })), String(playModes.division), value => setPlayMode('division', Number(value)));

    // ---- Камера и запись экрана: один блок в Controls (квадрат превью, камера, ● Записать / ■ Остановить) ----
    setupCameraStream(cameraTab);

    // ---- Экран: направление клавиатурного рулона (снизу вверх ↔ справа налево) ----
    displayTab.append(Toggle('Ноты справа налево', rollConfig.direction === 'left', v => setRollDirection(v ? 'left' : 'up')).el);

    createTempoDisplay(() => loopConfig.bpm, applyTempo, {
        metro,
        master: { get: () => Destination.volume.value, set: setMaster },
        record,
    });

    return config;
}
