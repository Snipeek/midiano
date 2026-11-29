import { Destination } from 'tone';
import { setupCameraStream } from './video';
import { metronomeConfig, setMetronome, updateMetronome } from './metronome';
import { drumsConfig, updateDrums, setDrumKit, DRUM_KITS, PADS } from './drums';
import { loop, loopConfig, loopToggle, loopClear, setLoopBpm, onLoopChange, saveLoopConfig } from './loop';
import { createTempoDisplay } from './tempo-display';
import { Panel, Stack, Button, Scrubber, Toggle } from './ui';
import { createLayersPanel } from './layers';
import { rollConfig, setRollDirection } from './planes';

const db = (v) => v + ' dB';

// Настройки: одна плоская панель своих контролов (src/ui.ts) вместо dat.gui
export const initGui = (def = {}, onUpdate = () => {}) => {
    const config = def;

    // Параметры из URL
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has('lib')) config.lib = urlParams.get('lib');
    if (urlParams.has('instrument')) config.instrument = urlParams.get('instrument');

    // Обновление URL и перезагрузка инструмента
    function update() {
        const url = new URL(window.location.href);
        url.searchParams.set('lib', config.lib);
        url.searchParams.set('instrument', config.instrument);
        window.history.pushState({}, '', url);
        onUpdate(config);
    }

    // Список инструментов для библиотеки
    async function loadInstruments(lib) {
        if (lib === 'Salamander') return ['grand-piano']; // Alexander Holm, CC-BY 3.0
        const response = await fetch(`https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/gh-pages/${lib}/names.json`)
            .then(args => args.json())
            .catch((e) => { console.warn('loadInstruments failed', e); if (import.meta.env.DEV) document.title = 'ERR: ' + e; return []; });
        return response.map(item => item + '-mp3');
    }

    // Инструмент (звук) — своя «шторка» над Controls
    const instr = Panel('Инструмент');
    const panel = Panel('Controls');
    // Барабаны и их микшер — отдельный блок ниже основной панели; между ними ресайзер
    const drums = Panel('Барабаны');
    const ctrl = Panel('Контроллер');
    Stack({ side: 'right' }, instr, panel, ctrl, drums);
    // Контролы лупера живут внутри панели «Дорожки»: передаём строителя, чтобы не плодить панель «Loop»;
    // панель возвращает хук записи — по нему верхняя капсула рисует кнопку ●
    // панели передаём хук темпа: включение лупа принимает его BPM как общий
    const layers = createLayersPanel(buildLoopControls, { setBpm: applyTempo });

    // ---- Транспорт: темп, темп по ударам и общая громкость живут в топ-баре сверху ----
    // Единый темп (как Tempo в Logic): луп и метроном подчиняются ему
    function applyTempo(v) {
        v = Math.round(Math.max(40, Math.min(500, v)));
        metronomeConfig.bpm = v;
        updateMetronome();
        setLoopBpm(v); // играющий луп ускоряется/замедляется с сохранением фазы
    }

    // Общая громкость всего звука — вертушка (9-й фейдер Arturia, CC 28, крутит её же)
    // Единая точка изменения общей громкости: вертушка «Master», фейдер, CC и топ-бар идут через неё,
    // поэтому все всегда показывают одно значение (объявлена ДО микшера и топ-бара — иначе TDZ)
    let mixer = null, faders = null;
    const setMaster = (v) => { Destination.volume.value = v; mixer?.set(8, v); faders?.set(8, v); };

    // ---- Инструмент ----
    instr.group('Инструмент');
    const libraries = ['Salamander', 'FatBoy', 'FluidR3_GM', 'MusyngKite', 'Tabla'];
    // Селект обязан записать выбор в config: иначе update() перезагрузит прежний инструмент
    const instrument = instr.select('Инструмент', [], config.instrument, (v) => { config.instrument = v; update(); });
    instr.select('Библиотека', libraries, config.lib, async (newLib) => {
        const list = await loadInstruments(newLib);
        config.lib = newLib;
        instrument.setOptions(list);
        // Нет инструмента из URL в этой библиотеке — берём первый (иначе селект пустой)
        instrument.set(list.includes(config.instrument) ? config.instrument : (list[0] ?? ''));
        update();
    });
    loadInstruments(config.lib).then((list) => {
        instrument.setOptions(list);
        instrument.set(list.includes(config.instrument) ? config.instrument : (list[0] ?? ''));
        if (config.instrument !== instrument.get()) { config.instrument = instrument.get(); update(); }
    });

    // ---- Loop: контролы лупера (внутри «Дорожек», вызывает createLayersPanel) ----
    // «Записать» → набить бит на пэдах → «Стоп» → бит крутится по кругу
    function buildLoopControls(box) {
        // Кнопка записи живёт в «Дорожках» рядом со «↺ Сброс» (создаёт layers.ts)
        // Громкость уже записанного лупа — отдельно от живых ударов по пэдам (удобно при овердабе)
        box.append(Scrubber({ label: 'Громкость лупа', min: -24, max: 24, step: 1, ticks: 0, value: loopConfig.volume, format: db, onChange: (v) => { loopConfig.volume = v; saveLoopConfig(); } }).el);
        box.append(Toggle('Квантовать по 16-м', loopConfig.quantize, (v) => { loopConfig.quantize = v; saveLoopConfig(); }).el);
        box.append(Toggle('Обрезать до ровного конца', loopConfig.trimEnd, (v) => { loopConfig.trimEnd = v; saveLoopConfig(); }).el);
    }

    // ---- Барабаны (отдельная панель) ----
    if ('padChannel' in config) {
        drums.group('Барабаны');
        drums.select('Набор барабанов', Object.keys(DRUM_KITS), drumsConfig.kit, (v) => setDrumKit(v));
        // Канал MIDI, на котором пэды шлют ноты (1–16), и громкость ударных
        drums.scrubber({ label: 'Канал пэдов (0 = выкл)', min: 0, max: 16, step: 1, ticks: 0, value: config.padChannel, onChange: (v) => { config.padChannel = v; } });
        drums.scrubber({ label: 'Нота пэда 1 (обычно 36)', min: 0, max: 120, step: 1, ticks: 0, value: drumsConfig.padBase, onChange: (v) => { drumsConfig.padBase = v; } });
        drums.scrubber({ label: 'Громкость барабанов', min: -24, max: 24, step: 1, ticks: 0, value: drumsConfig.volume, format: db, onChange: () => updateDrums() });

        // Микшер: 8 вертушек пэдов + Master. Фейдеры Arturia (CC 20–27 → пэды, 28 → Master)
        // двигают их через событие 'ui-faders-cc' из main.ts.
        drums.group('Микшер барабанов', false);
        // Единая точка изменения громкости пэдов: вертушка, фейдер и CC идут через setPad.
        // Общая громкость — setMaster (объявлена выше, у «Транспорт»).
        const setPad = (i, v) => { drumsConfig['pad' + i] = v; mixer?.set(i, v); faders?.set(i, v); };
        window.addEventListener('ui-faders-cc', (e) => e.detail.idx === 8 ? setMaster(e.detail.db) : setPad(e.detail.idx, e.detail.db));
        mixer = {
            set: (i, v) => mixerRows[i]?.set(v),
        };
        const mixerRows = [
            ...PADS.map((p, i) => drums.scrubber({ label: p.label, min: -24, max: 24, step: 1, ticks: 0,
                value: drumsConfig['pad' + i], format: db, onChange: (v) => setPad(i, v) })),
            drums.scrubber({ label: 'Master', min: -24, max: 24, step: 1, ticks: 0, value: 0, format: db, onChange: setMaster }),
        ];

        // ---- Панель «Контроллер»: зеркало 9 фейдеров Arturia ----
        ctrl.group('Фейдеры 1–9', false);
        faders = ctrl.faders([
            ...PADS.map((p, i) => ({ label: p.label, value: drumsConfig['pad' + i], onChange: (v) => setPad(i, v) })),
            { label: 'Master', value: 0, onChange: setMaster },
        ]);
    }

    // Метроном: тогл и его настройки живут в топ-баре (metronomeConfig остаётся источником состояния)
    const metro = {
        get: () => metronomeConfig.on,
        set: (v) => { metronomeConfig.on = v; setMetronome(v); },
        beats: { get: () => metronomeConfig.beatsPerBar, set: (v) => { metronomeConfig.beatsPerBar = v; updateMetronome(); } },
        volume: { get: () => metronomeConfig.volume, set: (v) => { metronomeConfig.volume = v; updateMetronome(); } },
    };

    // ---- Камера и запись экрана: один блок в Controls (квадрат превью, камера, ● Записать / ■ Остановить) ----
    setupCameraStream(panel);

    // ---- Экран: направление клавиатурного рулона (снизу вверх ↔ справа налево) ----
    panel.group('Экран');
    panel.toggle('Ноты справа налево', rollConfig.direction === 'left', (v) => setRollDirection(v ? 'left' : 'up'));

    createTempoDisplay(() => loopConfig.bpm, applyTempo, {
        metro,
        master: { get: () => Destination.volume.value, set: setMaster },
        record: layers.record,
    });

    return config;
}
