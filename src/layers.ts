// Панель «Дорожки» слева — сами лупы, как список чатов: новые сверху, можно группировать,
// действия — через контекстное меню по правой кнопке.
// «＋ Добавить» создаёт пустой слой и делает его активным; тогда в верхней капсуле появляется ● —
// она начинает и останавливает запись. Сброс активного слоя — только через API (resetActive), кнопки в панели нет.
// В строке лупа — мини-полоса лупа: цветные удары по пэдам, бегунок, при записи — красная.
// Управление лупером (громкость / квантование / обрезка) живёт здесь же.
import { loop, loopConfig, loopSnapshot, loopSelect, loopPlay, loopStop, loopClear, loopToggle, loopPhase, onLoopChange } from './loop';
import { start, context } from 'tone';
import { Panel, Button, Stack } from './ui';
import { createAiChat } from './ai-chat';

const KEY = 'midiano-layers:v1';
const GKEY = 'midiano-layers:collapsed';
const readAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } };
const writeAll = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* приватный режим */ } };

let items = readAll();
let activeId = null;
let collapsed = new Set((() => { try { return JSON.parse(localStorage.getItem(GKEY) || '[]'); } catch (e) { return []; } })());
const saveCollapsed = () => { try { localStorage.setItem(GKEY, JSON.stringify([...collapsed])); } catch (e) { /* */ } };
const groups = () => [...new Set(items.map(i => i.group).filter(Boolean))];
const barSeconds = (bpm) => (60 / (bpm || 90)) * 4;

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// Встроенное редактирование текста (переименование, название новой группы)
const inlineEdit = (span, initial, placeholder, onCommit) => {
    const input = el('input', 'ui-layer-input');
    input.value = initial; input.placeholder = placeholder; input.setAttribute('aria-label', placeholder);
    span.replaceWith(input); input.focus(); input.select();
    let done = false;
    const finish = (commit) => {
        if (done) return; done = true;
        const v = input.value.trim();
        if (commit && v) onCommit(v);
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
};

// Мини-полоса лупа в строке: как на рулоне — удары по позиции, цвет = пэд, белая голова при воспроизведении
const drawBar = (cv, hits, length, bpm, active, now) => {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(10, cv.clientWidth), hgt = 22;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hgt * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr); }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const rec = active && loop.state === 'rec';
    const has = length || hits.length;
    ctx.fillStyle = rec ? 'rgba(255, 80, 80, 0.25)' : has ? 'rgba(90, 220, 130, 0.25)' : 'rgba(255,255,255,0.06)';
    ctx.beginPath(); ctx.roundRect(0, 4, w, hgt - 8, 4); ctx.fill();
    if (rec) { // мигающая точка записи
        ctx.fillStyle = `rgba(255, 60, 60, ${(0.5 + 0.5 * Math.sin(now / 120)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(6, hgt / 2, 3, 0, Math.PI * 2); ctx.fill();
    }
    if (!has) return;
    const len = length || barSeconds(bpm);
    for (const hit of hits) {
        const x = Math.min(w - 3, Math.max(0, (hit.offset / len) * w));
        ctx.fillStyle = `hsla(${hit.pad * 45}, 70%, 65%, 0.9)`;
        ctx.fillRect(x - 1.5, 1, 3, hgt - 2);
    }
    if (active) {
        const phase = loopPhase();
        if (phase && phase.active) { ctx.fillStyle = '#fff'; ctx.fillRect(phase.progress * w - 1, 0, 2, hgt); }
    }
};

export function createLayersPanel(buildControls, hooks = {}) {
    const panel = Panel('Дорожки');
    const body = panel.el.querySelector('.ui-panel-body');
    let closeMenu = null;
    const closeCtx = () => { closeMenu?.(); };

    const activeItem = () => items.find(i => i.id === activeId) || null;

    // Включение лупа = загрузить его в лупер и принять его темм как общий (метроном + лупер).
    // Единая точка изменения темпа живёт в gui.ts (applyTempo) — сюда приходит хуком.
    const activate = (it) => {
        activeId = it.id;
        loopSelect(it);
        hooks.setBpm?.(it.bpm || 90);
    };

    // ---- Кнопки: «＋ Добавить» (новый пустой активный слой) и сброс ----
    // Самой записи здесь нет: она идёт кнопкой ● в верхней капсуле (хук record ниже)
    const addLayer = () => {
        const it = { id: Date.now(), name: `Луп ${items.length + 1}`, group: null, hits: [], length: 0, bpm: loopConfig.bpm };
        items = [it, ...items]; activeId = it.id;
        writeAll(items);
        loopClear();
        loopSelect(it); // пустой и активный: ждёт ● в верхней панели
    };
    const resetActive = () => {
        const it = activeItem();
        loopClear();
        if (it) { it.hits = []; it.length = 0; writeAll(items); }
        render();
    };
    // Луп от ИИ (в четвертях) → сохранённые удары слоя (offset в секундах). Звук включаем сами —
    // диалог могли открыть без клика по странице, loopPlay без running-контекста молча выходит
    const playAiLoop = async (it) => {
        await start();
        activate(it);
        loopPlay();
        render();
    };
    // Имя автоматическое («Луп N» или пустое) и не переписанное человеком — ИИ заменяет его названием стиля
    const autoName = (it) => !it.nameManual && (!it.name || /^Луп \d+$/.test(it.name));
    const applyAiLoop = async (it, spec) => {
        if (spec.name && autoName(it)) { it.name = spec.name; chat.setName(it.name); }
        const beatSec = 60 / spec.bpm;
        it.bpm = spec.bpm;
        it.hits = spec.hits.map(h => ({ pad: h.pad, offset: h.beat * beatSec, velocity: h.velocity }));
        it.length = spec.bars * 4 * beatSec;
        writeAll(items);
        await playAiLoop(it);
    };
    const btns = el('div', 'ui-layer-btns');
    btns.append(Button('＋ Добавить', addLayer).el);

    // Хук кнопки ● в верхней капсуле: видна, только когда есть активный слой;
    // клик — начать запись (пустой слой — с нуля, непустый — овердаб поверх игры) или остановить
    const record = {
        get: () => ({ visible: !!activeItem(), recording: loop.state === 'rec' && !!activeItem() }),
        toggle: async () => {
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
    const sync = () => {
        if (loop.state === 'rec' && !activeItem()) {
            const it = { id: Date.now(), name: `Луп ${items.length + 1}`, group: null, hits: [], length: 0, bpm: loop.bpm || 90 };
            items = [it, ...items]; activeId = it.id;
        }
        const it = activeItem();
        if (it && (loop.hits.length || loop.state === 'idle')) { Object.assign(it, loopSnapshot()); writeAll(items); }
        render();
    };
    onLoopChange(sync);

    // ---- Контекстное меню строки ----
    const openMenu = (it, x, y) => {
        closeCtx();
        const menu = el('div', 'ui-ctx'); menu.setAttribute('role', 'menu');
        const entry = (label, fn, danger) => {
            const b = el('button', 'ui-ctx-item' + (danger ? ' ui-ctx-danger' : ''), label);
            b.type = 'button'; b.setAttribute('role', 'menuitem');
            b.addEventListener('click', () => { closeCtx(); fn(); });
            menu.append(b);
        };
        entry('✎  Переименовать', () => {
            const span = list.querySelector(`[data-id="${it.id}"] .ui-layer-name`);
            if (span) inlineEdit(span, it.name, 'Название', (v) => { it.name = v; it.nameManual = true; writeAll(items); render(); }); // имя, данное человеком, ИИ не трогает
        });
        const others = groups().filter(g => g !== it.group);
        menu.append(el('div', 'ui-ctx-sep'));
        if (it.group) entry('↩  Убрать из группы', () => { delete it.group; writeAll(items); render(); });
        others.forEach(g => entry('▸  В группу «' + g + '»', () => moveToGroup(it, g)));
        entry('＋  В новую группу…', () => {
            const tmp = el('div'); tmp.style.position = 'fixed'; tmp.style.left = '-9999px'; document.body.append(tmp);
            const span = el('span'); tmp.append(span);
            inlineEdit(span, '', 'Название группы', (v) => { tmp.remove(); moveToGroup(it, v); });
        });
        menu.append(el('div', 'ui-ctx-sep'));
        entry('✕  Удалить', () => {
            items = items.filter(l => l.id !== it.id); writeAll(items);
            if (activeId === it.id) { activeId = null; loopClear(); }
            render();
        }, true);
        document.body.append(menu);
        const r = menu.getBoundingClientRect();
        menu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
        menu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
        menu.querySelector('button')?.focus();
        const onDown = (e) => { if (!menu.contains(e.target)) closeCtx(); };
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeCtx(); } };
        setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
        document.addEventListener('keydown', onKey, true);
        closeMenu = () => { menu.remove(); document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); closeMenu = null; };
    };

    const moveToGroup = (it, g) => {
        items = [it, ...items.filter(l => l !== it)]; // внутри группы — наверх, «актуальные поднимаются»
        it.group = g; writeAll(items); render();
    };

    const openGroupMenu = (g, x, y) => {
        closeCtx();
        const menu = el('div', 'ui-ctx'); menu.setAttribute('role', 'menu');
        const entry = (label, fn, danger) => {
            const b = el('button', 'ui-ctx-item' + (danger ? ' ui-ctx-danger' : ''), label);
            b.type = 'button'; b.addEventListener('click', () => { closeCtx(); fn(); });
            menu.append(b);
        };
        entry('✎  Переименовать группу', () => {
            const head = [...list.querySelectorAll('.ui-layer-head')].find(h => h.querySelector('.ui-layer-head-name')?.textContent === g);
            const sp = head?.querySelector('.ui-layer-head-name');
            if (sp) inlineEdit(sp, g, 'Название группы', (v) => {
                items.forEach(i => { if (i.group === g) i.group = v; });
                if (collapsed.has(g)) { collapsed.delete(g); collapsed.add(v); saveCollapsed(); }
                writeAll(items); render();
            });
        });
        entry('↩  Распаковать (убрать группу)', () => { items.forEach(i => { if (i.group === g) delete i.group; }); writeAll(items); render(); });
        entry('✕  Удалить группу и лупы', () => {
            const dead = items.filter(i => i.group === g);
            items = items.filter(i => i.group !== g); writeAll(items);
            if (dead.some(d => d.id === activeId)) { activeId = null; loopClear(); }
            render();
        }, true);
        document.body.append(menu);
        const r = menu.getBoundingClientRect();
        menu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
        menu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
        const onDown = (e) => { if (!menu.contains(e.target)) closeCtx(); };
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeCtx(); } };
        setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
        document.addEventListener('keydown', onKey, true);
        closeMenu = () => { menu.remove(); document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); closeMenu = null; };
    };

    // Короткая мета: название лупа важнее. Полный текст — в title.
    const meta = (it) => {
        const bars = Math.max(1, Math.round((it.length || barSeconds(it.bpm)) / barSeconds(it.bpm)));
        return { short: `${it.bpm || 90} BPM · ${bars}т · ${it.hits.length}у`, full: `${it.bpm || 90} BPM · ${bars} такт · ${it.hits.length} ударов` };
    };

    const row = (it) => {
        const active = it.id === activeId;
        const r = el('div', 'ui-layer' + (active ? ' ui-layer-active' : ''));
        r.dataset.id = it.id; r.setAttribute('role', 'button'); r.tabIndex = 0;
        r.title = 'Клик — выбрать луп · ▶/■ — запустить/остановить · правая кнопка — меню';
        const top = el('div', 'ui-layer-top');
        // Кнопка ▶ / ■ (тогл): запустить или остановить этот луп; клик по строке только выбирает его
        const playing = active && loop.state === 'play', recording = active && loop.state === 'rec';
        const playBtn = el('button', 'ui-layer-play' + (playing || recording ? ' ui-layer-play-on' : ''), playing || recording ? '■' : '▶');
        playBtn.type = 'button';
        playBtn.setAttribute('aria-label', playing ? 'Остановить' : 'Воспроизвести');
        playBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (recording || playing) { loopStop(); return; }
            // Инвариант: строка, которую запускают, сразу становится активной и перерисовывается —
            // даже если loopPlay молча выйдет (звук не включён). Иначе лупер держит данные одного лупа,
            // а подсветка и живая дорожка — другого, и чужие удары «переползают» в верхнюю строку.
            if (!active) activate(it);
            render();
            loopPlay();
        });
        top.append(el('i', 'ui-layer-dot' + (recording ? ' ui-layer-dot-rec' : '')));
        // Название слева, мелкая доп-инфо и кнопка ▶/■ справа на уровне заголовка; полоса лупа — ниже во всю ширину
        const m = meta(it);
        const metaEl = el('span', 'ui-layer-meta', m.short); metaEl.title = m.full;
        top.append(el('span', 'ui-layer-name', it.name));
        top.append(metaEl);
        top.append(playBtn); // кнопка плея — в правом углу строки
        r.append(top, el('canvas', 'ui-loop-bar'));
        const open = () => { if (active) return; activate(it); render(); };
        r.addEventListener('click', (e) => { if (e.target.closest('input')) return; open(); });
        r.addEventListener('keydown', (e) => {
            if (e.target !== r) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
            if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); openMenu(it, 0, r.getBoundingClientRect().top); }
        });
        r.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(it, e.clientX, e.clientY); });
        // Двойной клик — ИИ-чат: «сделай бит как в <трек>» применяет луп к этому слою
        r.addEventListener('dblclick', (e) => { if (e.target.closest('input, button')) return; open(); chat.open({ id: it.id, name: it.name || 'Без названия', loop: () => {
            // Текущий луп слоя отдаём чату — чтобы модель могла его обсудить («как бы ты назвал этот ритм?»)
            const bpm = it.bpm || 90, beatSec = 60 / bpm, cur = items.find(x => x.id === it.id);
            if (!cur || !cur.hits?.length) return null;
            return { bpm, bars: Math.max(1, Math.round((cur.length || 4 * beatSec) / (4 * beatSec))), hits: cur.hits.map(h => ({ pad: h.pad, beat: +(h.offset / beatSec).toFixed(3), velocity: h.velocity })) };
        } }, (spec) => applyAiLoop(it, spec)); });
        return r;
    };

    const section = (title, arr) => {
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
        arr.forEach(it => list.append(row(it)));
        if (title && !arr.length) list.append(el('div', 'ui-layers-empty ui-layers-empty-sm', 'Пустая группа'));
    };

    // Пустые и неактивные слои прячем: строка остаётся, пока в ней есть удары или она выбрана
    const shown = i => (i.hits && i.hits.length) || i.id === activeId;
    const render = () => {
        closeCtx();
        list.replaceChildren();
        if (!items.length) {
            list.append(el('div', 'ui-layers-empty', 'Пока пусто. Нажмите «＋ Добавить» — сверху появится ●, включите её и набейте бит по пэдам.'));
            return;
        }
        // В режиме чата — только обсуждаемый слой и актуальный (выбранный/играющий)
        if (chatLayerId !== null) { section(null, items.filter(i => i.id === chatLayerId || i.id === activeId)); return; }
        // Сначала «без группы» (актуальные), затем группы; внутри — новые сверху
        section(null, items.filter(i => !i.group && shown(i)));
        groups().forEach(g => section(g, items.filter(i => i.group === g && shown(i))));
        const hidden = items.filter(i => !shown(i)).length;
        if (hidden) list.append(el('div', 'ui-layers-empty ui-layers-empty-sm', `Скрыто пустых: ${hidden}`));
    };

    // Живая отрисовка: активная строка читает лупер напрямую (удары приходят без события),
    // остальные — свои сохранённые данные; счётчик ударов обновляется на лету
    let lastCount = -1;
    const tick = (now) => {
        list.querySelectorAll('.ui-layer').forEach(r => {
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
                    const m = r.querySelector('.ui-layer-meta');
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

    // Режим ИИ-чата живёт в этой же панели: список и кнопки прячутся, «← Назад» возвращает их
    // «← Назад» — голова, под ней строки лупов (▶/■ работают), под ними диалог
    let chatLayerId = null;
    const chat = createAiChat(() => { chat.close(); body.classList.remove('ui-chat-mode'); panel.el.style.height = ''; chatLayerId = null; render(); });
    // В режиме чата панель растёт под содержимое (иначе диалог обрезается сохранённой высотой списка)
    const openChat = chat.open; chat.open = (...a) => { body.classList.add('ui-chat-mode'); panel.el.style.height = 'auto'; chatLayerId = a[0].id; openChat(...a); render(); };
    body.append(btns, chat.head, list, chat.main);
    render();

    // Настройки лупера (громкость, квантование, обрезка) — «остров» в шапке: клик по ⚙ раскрывает шапку с ними
    const wrap = el('div', 'ui-island-wrap');
    const island = el('div', 'ui-island'); if (buildControls) buildControls(island); wrap.append(island);
    const gear = el('button', 'ui-gear'); gear.type = 'button'; gear.title = 'Настройки лупа'; gear.setAttribute('aria-label', 'Настройки лупа'); gear.textContent = '⚙';
    const toggleIsland = (force) => { const on = force === undefined ? !wrap.classList.contains('open') : force; wrap.classList.toggle('open', on); panel.el.classList.toggle('island-open', on); gear.classList.toggle('ui-gear-on', on); gear.setAttribute('aria-expanded', String(on)); };
    gear.addEventListener('click', () => toggleIsland());
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleIsland(false); });
    // «Остров» — отдельный блок сразу под шапкой (внутри шапки он наследует её шрифт и обрезается по высоте)
    const head = panel.el.querySelector('.ui-panel-head');
    head.append(gear); head.after(wrap);

    Stack({ side: 'left', minWidth: 160, maxWidth: 480 }, panel);
    return { resetActive, render, record };
}
