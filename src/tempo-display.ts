import { onPracticeChange, practiceActive } from './practice';
// Топ-бар по центру сверху: метроном · темп (LCD как в Logic Pro) · общая громкость.
// Темп: тянуть вверх/вниз — изменить; клик без движения — ввести с клавиатуры.
// Показывает и меняет тот же общий темп (loopConfig.bpm), что и ползунок в GUI.
// Метроном и громкость — те же, что в панелях: бар читает состояние сам (фейдеры, CC, панель),
// а изменения шлёт через переданные хуки, поэтому всё всегда синхронно.

import { Scrubber, ScrubberOpts } from './ui';
import { clampBpm } from './domain/tempo';

const dbFmt = (v: number): string => (v <= -60 ? '−∞' : Math.round(v) + ' dB');

/** Хуки состояния: бар читает значения сам и шлёт изменения через set — все источники остаются синхронными. */
export type TempoDisplayHooks = {
    metro?: { get: () => boolean; set: (v: boolean) => void; beats?: { get: () => number; set: (v: number) => void } };
    master?: { get: () => number; set: (v: number) => void };
    record?: { get: () => { visible: boolean; recording: boolean }; toggle: () => Promise<void> };
};

export function createTempoDisplay(getBpm: () => number, setBpm: (v: number) => void, hooks: TempoDisplayHooks = {}): void {
    const style = document.createElement('style');
    style.textContent = `
/* Как Dynamic Island: одна капсула, в компактном виде — только главное, без вложенных коробок;
   сегменты разделены тонкими линиями; настройки метронома показываются, когда он включён */
#top-bar{position:fixed;top:8px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:stretch;padding:0 8px;z-index:1002;
  font-family:-apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif;color:var(--text);background:#0f1118;border:1px solid var(--line-strong);
  border-radius:22px;box-shadow:0 8px 28px rgba(0,0,0,.55);min-height:44px;justify-content:center;transition:min-width 220ms cubic-bezier(.23,1,.32,1)}
#top-bar[hidden]{display:none}
.tb-row{display:flex;align-items:center;gap:0;height:44px}
.tb-sep{display:block;width:1px;height:18px;background:var(--line-strong);margin:0 2px;flex:0 0 auto}
.tb-sep[hidden]{display:none}
#top-bar > *{transition:opacity 180ms}
#tempo-display{display:flex;align-items:baseline;gap:5px;padding:0 14px;background:transparent;border:none;border-radius:12px;color:var(--text);
  font:600 22px/1 -apple-system,"SF Pro Display","Helvetica Neue",Arial,sans-serif;user-select:none;cursor:ns-resize;
  box-shadow:none;transition:border-color .15s,color .15s,background .15s}
#tempo-display:hover{background:var(--bg-hover)}
#tempo-display .td-unit{font-size:10px;color:var(--muted);letter-spacing:.08em}
#tempo-display.td-drag{border-color:var(--accent);color:var(--accent)}
#tempo-display .td-label{font-size:10px;letter-spacing:.15em;color:var(--muted)}
#tempo-display .td-value{font-variant-numeric:tabular-nums;min-width:2.2ch;text-align:right}
#tempo-display .td-unit{font-size:11px;color:var(--muted)}
#tempo-display input{width:80px;font:inherit;color:inherit;background:var(--bg-control);border:1px solid var(--line-strong);border-radius:4px;
  text-align:right;outline:none;-moz-appearance:textfield}
#tempo-display input::-webkit-outer-spin-button,#tempo-display input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.tb-metro{width:38px;height:32px;box-sizing:border-box;padding:0;border-radius:12px;border:none;background:transparent;color:var(--muted);
  cursor:pointer;display:flex;align-items:center;justify-content:center;user-select:none;transition:color .15s,background .15s}
.tb-metro svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.tb-metro:hover{color:var(--text);background:var(--bg-hover)}
.tb-metro.on{color:var(--accent);background:var(--accent-soft)}
/* Кнопка записи ●: появляется, только когда в «Дорожках» есть активный слой; при записи — красная и пульсирует */
.tb-rec{width:38px;height:32px;box-sizing:border-box;padding:0;border-radius:12px;border:none;background:transparent;color:var(--muted);
  cursor:pointer;display:flex;align-items:center;justify-content:center;user-select:none;transition:color .15s,background .15s}
.tb-rec[hidden]{display:none}
.tb-rec svg{width:18px;height:18px;stroke:currentColor;stroke-width:1.8;fill:none}
.tb-rec:hover{color:var(--text);background:var(--bg-hover)}
.tb-rec.on{color:var(--recording-color,#ff4a4a);background:rgba(255,80,80,.12);animation:tb-pulse 1s ease-in-out infinite}
.tb-rec.on svg{fill:currentColor;stroke:none}
@keyframes tb-pulse{0%,100%{opacity:1}50%{opacity:.55}}
.tb-master{height:32px;box-sizing:border-box;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:12px;border:none;
  background:transparent;color:var(--muted);font:500 10px/1 -apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase}
/* Наши Scrubber внутри капсулы: без фона и рамки, как сегменты островка */
#top-bar .ui-scrubber{flex:0 0 210px;height:32px;background:transparent;border-radius:12px}
#top-bar .ui-scrubber:hover{background:var(--bg-hover)}
#top-bar .ui-scrubber .ui-label{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);left:12px}
#top-bar .ui-scrubber .ui-val{font-size:11px;font-weight:600}
#top-bar .ui-scrubber.ui-collapsed{flex:0 0 auto;width:auto;padding:0 8px} /* свёрнуто: капсула по ширине значения */
#top-bar .ui-scrubber.ui-collapsed{display:flex;align-items:center;justify-content:center}
#top-bar .ui-scrubber.ui-collapsed .ui-val{position:static;transform:none;line-height:1;top:auto} /* значение в потоке, по центру капсулы */
#top-bar .ui-scrubber.ui-collapsed .ui-label{display:none} /* свёрнуто: только значение */
#top-bar .ui-scrubber.ui-collapsed .ui-val{color:var(--text);font-weight:600}
.tb-pop > .ui-scrubber{flex:1 1 0;min-width:0;background:var(--bg-control)!important}
.tb-metro-wrap{display:flex;align-items:center}
/* Второй ряд — «Долей в такте»: виден, только когда метроном включён (не на ховере) */
.tb-pop{display:grid;grid-template-columns:1fr;gap:8px 20px;max-height:0;opacity:0;overflow:hidden;padding:0 6px;
  border-top:1px solid transparent;transition:max-height 220ms cubic-bezier(.23,1,.32,1),opacity 180ms,padding 220ms,border-color 180ms}
#top-bar.metro-on{min-width:460px}
#top-bar.metro-on .tb-pop{max-height:60px;opacity:1;padding:8px 6px 10px;border-top-color:var(--line-strong)}
.tb-pop > .ui-scrubber{height:32px}
.tb-pop > .ui-scrubber[hidden]{display:none}
.tb-master .tb-db{font-variant-numeric:tabular-nums;min-width:5ch;text-align:right;color:var(--text);text-transform:none;letter-spacing:0;font-size:11px}`;
    document.head.append(style);

    const bar = document.createElement('div');
    bar.id = 'top-bar';
    const updatePracticeVisibility = (): void => { bar.hidden = practiceActive(); };
    onPracticeChange(updatePracticeVisibility);
    updatePracticeVisibility();
    const row = document.createElement('div');
    row.className = 'tb-row';
    bar.append(row);
    const sep = (): HTMLElement => { const s = document.createElement('i'); s.className = 'tb-sep'; return s; };
    const box = document.createElement('div');
    box.id = 'tempo-display';
    box.title = 'Темп: тяните вправо/влево или кликните, чтобы ввести';
    box.innerHTML = '<span class="td-value"></span><span class="td-unit">BPM</span>';
    row.append(box);
    document.body.append(bar);
    const value = box.querySelector('.td-value') as HTMLElement;

    // Бар стоит строго по центру окна (left:50% + translateX(-50%) в CSS), независимо от ширины сайдбаров.
    // Следим только за общим темпом (его меняют GUI, метроном, автоподстройка после записи).
    let shown: number | null = null;
    (function tick() {
        const v = getBpm();
        if (v !== shown) { shown = v; value.textContent = String(v); }
        requestAnimationFrame(tick);
    })();

    // Тянуть вправо/влево: 4 px = 1 BPM (вправо — быстрее)
    let dragging = false, moved = false, startX = 0, startV = 0;
    box.addEventListener('pointerdown', (e) => {
        if (e.target instanceof Element && e.target.tagName === 'INPUT') return;
        dragging = true; moved = false; startX = e.clientX; startV = getBpm();
        box.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    box.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        if (Math.abs(dx) > 2) { moved = true; box.classList.add('td-drag'); }
        if (moved) setBpm(clampBpm(startV + Math.round(dx / 4)));
    });
    box.addEventListener('pointerup', () => {
        if (!dragging) return;
        dragging = false;
        box.classList.remove('td-drag');
        if (!moved) beginEdit();
    });

    // Ввод с клавиатуры: Enter — применить, Esc — отмена, потеря фокуса — применить
    function beginEdit(): void {
        const input = document.createElement('input');
        input.type = 'number'; input.min = '40'; input.max = '500'; input.step = '1';
        input.value = String(getBpm());
        value.replaceWith(input);
        input.focus(); input.select();
        let closed = false;
        const done = (apply: boolean) => {
            if (closed) return; // Enter и последующий blur не должны закрывать дважды
            closed = true;
            if (apply) { const v = parseInt(input.value, 10); if (!isNaN(v)) setBpm(clampBpm(v)); }
            input.replaceWith(value);
            // Обновляем подпись сразу: rAF-тик может не работать в фоновой вкладке
            value.textContent = String(getBpm());
        };
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') done(true);
            else if (e.key === 'Escape') done(false);
            e.stopPropagation();
        });
        input.addEventListener('blur', () => done(true));
    }

    // ---- Метроном (слева): кнопка-тогл; настройки метронома — второй ряд шторки, всегда видны.
    // Состояние читаем сами, чтобы совпадать с любыми внешними изменениями ----
    const metro = hooks.metro;
    if (metro) {
        const m = document.createElement('button');
        m.type = 'button'; m.className = 'tb-metro';
        m.setAttribute('role', 'switch'); m.setAttribute('aria-label', 'Метроном');
        m.title = 'Метроном: включить / выключить';
        // Иконка метронома (пирамида с маятником и грузиком); цвет — текущее состояние
        m.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8l4 18H4z"/><path d="M12 18.5 16.5 7"/><circle cx="15" cy="11.5" r="1.6"/><path d="M12 21v-.5"/></svg>';
        row.prepend(m, sep());
        let shownOn: boolean | null = null;
        m.addEventListener('click', () => metro.set(!metro.get()));
        (function tick() {
            const on = !!metro.get();
            if (on !== shownOn) { shownOn = on; m.classList.toggle('on', on); bar.classList.toggle('metro-on', on); m.setAttribute('aria-checked', String(on)); }
            requestAnimationFrame(tick);
        })();

        // Второй ряд шторки: «Долей в такте». Громкость метронома — только в панели Controls, здесь не дублируем
        const pop = document.createElement('div');
        pop.className = 'tb-pop';
        bar.append(pop);
        const scrub = (opts: ScrubberOpts, get: () => number, set: (v: number) => void) => {
            const s = Scrubber({ ...opts, ticks: 0, value: get(), onChange: set });
            pop.append(s.el);
            let last: number | null = null;
            (function tick() { const x = get(); if (x !== last) { last = x; s.set(x); } requestAnimationFrame(tick); })();
            return s;
        };
        const beats = metro.beats;
        if (beats) scrub({ label: 'Долей в такте', min: 2, max: 12, step: 1, format: (v) => String(Math.round(v)) }, beats.get, beats.set);
    }

    // ---- Общая громкость (справа): наш Scrubber −24…+24 dB; читаем сами (фейдеры, CC) ----
    const master = hooks.master;
    if (master) {
        // Свёрнуто: только значение, без трека. Клик разворачивает диапазон, клик снаружи — сворачивает обратно.
        const collapse = (): void => s.el.classList.add('ui-collapsed');
        const outside = (e: PointerEvent): void => {
            if (!s.el.contains(e.target as Node)) { collapse(); document.removeEventListener('pointerdown', outside, true); }
        };
        const s = Scrubber({ label: 'Общая громкость', min: -24, max: 24, step: 1, ticks: 0, value: master.get(), format: dbFmt, onChange: master.set,
            onExpand: () => document.addEventListener('pointerdown', outside, true) });
        s.el.classList.add('ui-collapsed');
        row.append(sep(), s.el);
        let shownDb: number | null = null;
        (function tick() { const db = master.get(); if (db !== shownDb) { shownDb = db; s.set(db); } requestAnimationFrame(tick); })();
    }

    // ---- Запись ● (крайняя слева): видна, только когда в «Дорожках» есть активный слой;
    // клик — начать запись, повторный — остановить (луп сохраняется и играет) ----
    const record = hooks.record;
    if (record) {
        const rec = document.createElement('button');
        rec.type = 'button'; rec.className = 'tb-rec'; rec.hidden = true;
        rec.title = 'Записать: ударьте по пэдам. Ещё раз — остановить';
        rec.setAttribute('aria-label', 'Записать');
        rec.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/></svg>';
        rec.addEventListener('click', () => { void record.toggle(); });
        const recSep = sep(); // разделитель живёт вместе с кнопкой: нет кнопки — нет и его
        row.prepend(rec, recSep);
        let shownKey: string | null = null;
        (function tick() {
            const s = record.get();
            const key = (s.visible ? 'v' : '-') + (s.recording ? 'r' : '-');
            if (key !== shownKey) {
                shownKey = key;
                rec.hidden = !s.visible; recSep.hidden = !s.visible;
                rec.classList.toggle('on', !!s.recording);
                rec.setAttribute('aria-pressed', String(!!s.recording));
                rec.setAttribute('aria-label', s.recording ? 'Остановить запись' : 'Записать');
            }
            requestAnimationFrame(tick);
        })();
    }
}
