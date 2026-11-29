// Собственные контролы в стиле SmoothUI Scrubber (https://smoothui.dev, MIT):
// капсула-бегунок, тик-марки, моноширинное значение справа, spring-анимация на чистом CSS.
// Без React/Tailwind — vanilla TS. Все контролы возвращают объект с set()/get и onChange().

// ---------- базовая обёртка ----------
const h = (tag, attrs = {}, ...children) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') e.className = v;
        else if (k === 'style') e.style.cssText = v;
        else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (v !== undefined && v !== null) e.setAttribute(k, v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
};

const css = `
/* Палитра: все цвета — только через эти переменные */
:root{
  --bg-page:#07080c;      /* страница и холст рулона */
  --bg-panel:#171920;     /* панели, поповеры, заголовки групп */
  --bg-control:#1e212b;   /* слайдеры, кнопки, селекты, поле поиска */
  --bg-hover:#262a36;     /* ховер контролов и опций */
  --bg-input:#0f1118;     /* поле ввода значения */
  --line:#222639;         /* рамки панелей, разделитель */
  --line-strong:#2c3142;  /* линии внутри панели, скроллбар */
  --text:#e6e8f0;
  --muted:#8f95aa;        /* заголовки групп, «ничего не найдено» */
  --dim:#5c6278;          /* плейсхолдеры, неактивные точки */
  --accent:#c9d4ff;       /* включённое состояние, фокус */
  --accent-soft:rgba(201,212,255,.18);
  --fill:rgba(230,232,240,.10);   /* заполнение слайдера */
  --tick:rgba(230,232,240,.22);   /* деления */
  --thumb:rgba(230,232,240,.85); /* бегунок */
  --shadow:0 8px 24px rgba(0,0,0,.45);
}
body{margin:0;background:var(--bg-page)}
.ui-panel{position:fixed;top:10px;right:10px;bottom:auto;max-height:58vh;width:300px;z-index:1001;display:flex;flex-direction:column;
  background:var(--bg-panel);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);overflow:hidden;
  color:var(--text);font:13px/1.3 -apple-system,"Helvetica Neue",Arial,sans-serif}
.ui-panel-head{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--line);
  font-weight:600;letter-spacing:.02em}
/* Единый вертикальный ритм панели: отступ задаёт само тело панели, а не отдельные контейнеры.
   Любой контрол (Scrubber, Toggle, Button, группа, кастомный блок) получает одинаковый зазор. */
.ui-panel-body{display:flex;flex-direction:column;gap:8px;overflow-y:auto;padding:8px 12px 14px;scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.ui-panel-body > *{flex:0 0 auto;margin-top:0;margin-bottom:0}
/* Колонка панелей с ресайзерами между ними */
.ui-col{position:fixed;top:10px;right:10px;bottom:10px;width:300px;z-index:1001;display:flex;flex-direction:column}
.ui-col .ui-panel{position:static;max-height:none;min-height:0;width:auto;box-shadow:none}
.ui-col .ui-panel.ui-top{flex:0 0 auto}
.ui-col .ui-panel.ui-bottom{flex:1 1 0}
.ui-col .ui-panel.ui-mid{flex:0 0 auto}
.ui-col .ui-panel-body{flex:1 1 0;min-height:0}
.ui-resize{flex:0 0 14px;margin:0;cursor:row-resize;display:flex;align-items:center;justify-content:center;touch-action:none;z-index:2}
.ui-resize:before{content:"";width:40px;height:3px;border-radius:2px;background:var(--line);transition:background 150ms}
.ui-resize:hover:before,.ui-resize.ui-active:before{background:var(--accent)}
/* Группа не липкая: при прокрутке ничего не наезжает на соседние контролы */
.ui-group{margin-top:2px;margin-bottom:0}
.ui-group-head{display:flex;align-items:center;gap:6px;width:100%;padding:7px 0 5px;background:none;border:0;color:var(--muted);
  font:600 10px -apple-system,Arial,sans-serif;letter-spacing:.15em;text-transform:uppercase;cursor:pointer;text-align:left;transition:color 150ms}
.ui-group-head:hover{color:var(--text)}
.ui-group-head .ui-chev{display:inline-block;transition:transform 200ms cubic-bezier(.34,1.56,.64,1);font-size:9px}
.ui-group.ui-closed .ui-chev{transform:rotate(-90deg)}
.ui-group-body{display:flex;flex-direction:column;gap:8px;padding:4px 0 2px}
.ui-group.ui-closed .ui-group-body{display:none}
.ui-row{margin:6px 0}
.ui-hide-btn{position:fixed;top:10px;right:10px;z-index:1001;background:var(--bg-panel);border:1px solid var(--line);border-radius:10px;
  color:var(--text);padding:10px 12px;cursor:pointer;font:600 12px -apple-system,Arial,sans-serif}
.ui-icon{cursor:pointer;color:var(--muted);font-size:14px;line-height:1;padding:0 2px;background:none;border:0}
.ui-icon:hover{color:var(--text)}

/* Scrubber */
.ui-scrubber{position:relative;height:36px;border-radius:8px;background:var(--bg-control);overflow:hidden;cursor:pointer;
  user-select:none;touch-action:none;outline:none;transition:background 150ms}
.ui-scrubber:hover{background:var(--bg-hover)}
.ui-scrubber:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ui-scrubber .ui-fill{position:absolute;top:0;bottom:0;left:0;background:var(--fill);border-radius:8px;
  transition:width 150ms cubic-bezier(.23,1,.32,1)}
.ui-scrubber .ui-ticks{position:absolute;inset:0;pointer-events:none}
.ui-scrubber .ui-tick{position:absolute;top:50%;width:1px;height:6px;border-radius:999px;background:var(--tick);
  transform:translate(-50%,-50%)}
.ui-scrubber .ui-thumb{position:absolute;top:50%;margin-left:-2px;transform:translateX(-50%) translateY(-50%);z-index:3;
  transition:left 150ms cubic-bezier(.23,1,.32,1)}
.ui-scrubber .ui-thumb i{display:block;width:4px;height:22px;border-radius:999px;background:var(--thumb);
  opacity:.15;transform:scale(.7);transition:transform 250ms cubic-bezier(.34,1.56,.64,1),opacity 250ms}
.ui-scrubber.ui-active .ui-thumb i{opacity:.8;transform:scale(1)}
.ui-scrubber.ui-drag .ui-fill,.ui-scrubber.ui-drag .ui-thumb{transition:none}
.ui-scrubber .ui-label{position:absolute;left:12px;top:50%;transform:translateY(-50%);font-weight:500;z-index:4;
  pointer-events:none;white-space:nowrap}
.ui-scrubber .ui-val{position:absolute;right:10px;top:50%;transform:translateY(-50%);z-index:4;pointer-events:none;
  font:500 13px ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.ui-scrubber input{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:72px;z-index:5;background:var(--bg-input);
  color:var(--text);border:1px solid var(--accent);border-radius:4px;text-align:right;padding:3px 6px;outline:none;
  font:500 13px ui-monospace,Menlo,monospace;-moz-appearance:textfield}
.ui-scrubber input::-webkit-outer-spin-button,.ui-scrubber input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}

/* Кнопки, переключатели, селекты, поле «только чтение» */
.ui-btn{display:flex;align-items:center;gap:8px;width:100%;height:36px;padding:0 12px;border:0;border-radius:8px;
  background:var(--bg-control);color:var(--text);font:500 13px -apple-system,Arial,sans-serif;cursor:pointer;user-select:none;text-align:left;
  transition:background 150ms,transform 150ms cubic-bezier(.34,1.56,.64,1)}
.ui-btn:hover{background:var(--bg-hover)}
.ui-btn:active{transform:scale(.985)}
.ui-btn.ui-on{background:var(--accent-soft);color:var(--accent)}
.ui-btn .ui-dot{width:8px;height:8px;border-radius:999px;background:var(--dim);transition:background 150ms,box-shadow 150ms}
.ui-btn.ui-on .ui-dot{background:var(--accent);box-shadow:0 0 8px var(--accent)}
.ui-select .ui-select-btn{justify-content:space-between}
.ui-sel-chev{margin-left:auto;color:var(--muted);font-size:11px;transition:transform 200ms cubic-bezier(.34,1.56,.64,1)}
.ui-select.ui-open .ui-sel-chev{transform:rotate(180deg)}
.ui-sel-pop{position:fixed;z-index:1003;display:flex;flex-direction:column;background:var(--bg-panel);color:var(--text);font:500 13px -apple-system,Arial,sans-serif;border:1px solid var(--line);border-radius:10px;
  box-shadow:var(--shadow);overflow:hidden;min-width:220px}
.ui-sel-search[hidden]{display:none}
.ui-sel-search{margin:8px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg-control);color:var(--text);
  font:500 13px -apple-system,Arial,sans-serif;outline:none;transition:border-color 150ms}
.ui-sel-search:hover{border-color:var(--line-strong)}
.ui-sel-search:focus{border-color:var(--accent)}
.ui-sel-list{max-height:260px;overflow-y:auto;padding:4px;scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.ui-sel-opt{height:34px;line-height:34px;padding:0 10px;border-radius:6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background 100ms}
.ui-sel-opt:hover,.ui-sel-opt.ui-hl{background:var(--bg-hover)}
.ui-sel-opt.ui-cur{color:var(--accent)}
.ui-sel-empty{padding:6px 10px 10px;color:var(--muted);font-size:12px}
.ui-readonly{position:relative;height:36px;border-radius:8px;background:var(--bg-control);display:flex;align-items:center;padding:0 12px}
.ui-readonly .ui-val{position:static;margin-left:auto;transform:none;font:500 13px ui-monospace,Menlo,monospace}
/* Левая колонка «Дорожки»: ширина задаётся Sidebar-компонентом */
.ui-col-left{left:10px;right:auto}
/* Строка лупа: кнопки, контролы лупера, мини-полоса */
.ui-layer-btns{display:flex;gap:6px}
.ui-layer-btns > *{flex:1 1 0}
.ui-loop-controls{display:flex;flex-direction:column;gap:8px}
.ui-layer-top{width:100%;display:flex;align-items:baseline;gap:8px}
.ui-layer-top .ui-layer-dot{align-self:center}
.ui-layer-play{flex:0 0 auto;align-self:center;margin-left:8px;width:22px;height:22px;border-radius:50%;border:1px solid var(--line-strong);background:transparent;color:var(--text);cursor:pointer;font:600 9px/1 -apple-system,Arial,sans-serif;padding:0;display:inline-flex;align-items:center;justify-content:center;transition:background 120ms,color 120ms}
.ui-layer-play:hover{background:rgba(255,255,255,.08)}
.ui-layer-play-on{background:#4ade80;border-color:#4ade80;color:#0b0d12}
.ui-layer-name{flex:1 1 0;min-width:0} /* базис 0: при нехватке места сначала ужимается meta, а не название */
.ui-layer-meta{flex:0 1 auto;min-width:0;font:500 10px ui-monospace,Menlo,monospace;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-loop-bar{display:block;width:100%;height:22px;margin-top:2px}
.ui-layer-dot-rec{background:#ff4a4a;box-shadow:0 0 6px rgba(255,60,60,.8)}
.ui-btn-rec{color:#ff6b6b;border-color:rgba(255,80,80,.5)}
/* Заголовки групп дорожек */
.ui-layer-head{display:flex;align-items:center;gap:6px;padding:6px 6px 4px 4px;border-radius:6px;cursor:pointer;user-select:none;outline:none;color:var(--muted)}
.ui-layer-head:hover,.ui-layer-head:focus-visible{background:var(--bg-hover);color:var(--text)}
.ui-layer-chev{width:0;height:0;border-left:5px solid currentColor;border-top:4px solid transparent;border-bottom:4px solid transparent;transition:transform 120ms;transform-origin:2px 4px}
.ui-layer-head-closed .ui-layer-chev{transform:rotate(0)}
.ui-layer-head:not(.ui-layer-head-closed) .ui-layer-chev{transform:rotate(90deg)}
.ui-layer-head-name{flex:1 1 0;min-width:0;font:700 11px -apple-system,Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-layer-head-count{font:600 10px ui-monospace,Menlo,monospace;color:var(--dim)}
.ui-layers-empty-sm{padding:4px 10px}
.ui-layer-input{width:100%;min-width:0;height:24px;padding:0 6px;border:1px solid var(--accent);border-radius:6px;background:var(--bg-panel);color:var(--text);font:600 12px -apple-system,Arial,sans-serif;outline:none}
/* Контекстное меню */
.ui-ctx{position:fixed;z-index:2000;min-width:190px;padding:4px;background:var(--bg-panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.5)}
.ui-ctx-item{display:flex;align-items:center;width:100%;height:30px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--text);font:500 12px -apple-system,Arial,sans-serif;text-align:left;cursor:pointer;white-space:nowrap}
.ui-ctx-item:hover,.ui-ctx-item:focus-visible{background:var(--bg-hover);outline:none}
.ui-ctx-danger{color:#ff8a8a}
.ui-ctx-sep{height:1px;margin:4px 6px;background:var(--line)}
/* Ручка ширины колонки */
.ui-resize-w{position:absolute;top:0;bottom:0;width:8px;cursor:col-resize;touch-action:none;z-index:3;outline:none}
.ui-resize-w-right{left:-4px}
.ui-resize-w-left{right:-4px}
.ui-resize-w::after{content:'';position:absolute;top:0;bottom:0;left:3px;width:2px;background:transparent;border-radius:1px;transition:background 120ms}
.ui-resize-w:hover::after,.ui-resize-w.ui-active::after,.ui-resize-w:focus-visible::after{background:var(--accent)}
.ui-layers{display:flex;flex-direction:column;gap:4px;margin-top:6px}
.ui-layers-empty{color:var(--dim);font:500 11px -apple-system,Arial,sans-serif;line-height:1.5;padding:6px 2px}
.ui-layer{display:flex;flex-direction:column;align-items:stretch;gap:2px;padding:8px 8px 8px 10px;border-radius:8px;background:var(--bg-control);cursor:pointer;user-select:none;outline:none;border:1px solid transparent;transition:background 120ms,border-color 120ms}
.ui-layer-top{width:100%}
.ui-layer:hover{background:var(--bg-hover)}
.ui-layer:focus-visible{border-color:var(--accent)}
.ui-layer-active{border-color:var(--line-strong);background:var(--bg-hover)}
.ui-layer-dot{width:8px;height:8px;border-radius:50%;background:var(--line-strong);flex:0 0 auto}
.ui-layer-active .ui-layer-dot{background:var(--accent);box-shadow:0 0 6px var(--accent)}
.ui-layer-main{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px}
.ui-layer-name{font:600 12px -apple-system,Arial,sans-serif;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-layer-meta{font:500 10px ui-monospace,Menlo,monospace;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-layer-x{flex:0 0 auto;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:var(--dim);font:500 16px/1 ui-monospace,Menlo,monospace;cursor:pointer;opacity:0;transition:opacity 120ms,background 120ms}
.ui-layer:hover .ui-layer-x,.ui-layer-x:focus-visible{opacity:1}
.ui-layer-x:hover{background:var(--bg-panel);color:var(--text)}
@media (max-width:900px){.ui-col-left{display:none}}
/* Плейсхолдеры */
.ui-sel-search::placeholder,.ui-scrubber input::placeholder{color:var(--dim);opacity:1}
/* Вертушки (detent dial) */
/* Вертикальные фейдеры (зеркало контроллера) */
.ui-faders{display:flex;gap:3px;height:150px;margin:6px 0 4px}
.ui-fader-col{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:stretch;gap:3px}
.ui-fl-num{font:600 9px ui-monospace,Menlo,monospace;color:var(--dim);text-align:center}
.ui-fader{flex:1 1 0;position:relative;background:var(--bg-control);border-radius:6px;cursor:pointer;user-select:none;touch-action:none;outline:none;overflow:hidden;transition:background 150ms}
.ui-fader:hover,.ui-fader.ui-active{background:var(--bg-hover)}
.ui-fader:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ui-fl-fill{position:absolute;left:0;right:0;bottom:0;background:var(--fill);border-radius:0 0 6px 6px}
.ui-fl-thumb{position:absolute;left:4px;right:4px;height:10px;margin-bottom:-5px;border-radius:2px;background:var(--thumb);box-shadow:0 1px 4px rgba(0,0,0,.6);pointer-events:none}
.ui-fl-zero{position:absolute;left:4px;right:4px;top:50%;height:1px;background:var(--tick);pointer-events:none}
.ui-fl-name{font:600 7px -apple-system,Arial,sans-serif;letter-spacing:0;text-transform:uppercase;color:var(--muted);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-fl-val{font:500 10px ui-monospace,Menlo,monospace;text-align:center;color:var(--text);font-variant-numeric:tabular-nums}
.ui-dials{display:grid;grid-template-columns:repeat(4,1fr);gap:2px 0;justify-items:center;margin:6px 0 2px}
.ui-dial{position:relative;user-select:none;touch-action:none;outline:none}
.ui-dial svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.ui-dl-line{stroke:var(--line-strong);stroke-width:1.5;transition:stroke 150ms}
.ui-dl-line.ui-lit{stroke:var(--muted)}
.ui-dl-line.ui-cur{stroke:var(--accent)}
.ui-dial-knob{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:50%;background:var(--bg-control);
  border:1px solid var(--line-strong);box-shadow:var(--shadow);display:flex;flex-direction:column;align-items:center;justify-content:center;
  cursor:grab;outline:none;transition:border-color 150ms}
.ui-dial.ui-grab .ui-dial-knob{cursor:grabbing;border-color:var(--muted)}
.ui-dial-knob:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
.ui-dial-ind{position:absolute;inset:0;pointer-events:none;will-change:transform}
.ui-dial-ind i{position:absolute;top:3px;left:50%;width:3px;height:9px;margin-left:-1.5px;border-radius:2px;background:var(--text)}
.ui-dial-name{font:600 8px -apple-system,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);white-space:nowrap;max-width:90%;overflow:hidden;text-overflow:ellipsis}
.ui-dial-val{font:500 11px ui-monospace,Menlo,monospace;color:var(--text);font-variant-numeric:tabular-nums;line-height:1.2}
.ui-dial-min,.ui-dial-max{display:none;position:absolute;font:500 9px ui-monospace,Menlo,monospace;color:var(--dim);transform:translate(-50%,-50%);pointer-events:none;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.ui-scrubber .ui-fill,.ui-scrubber .ui-thumb,.ui-scrubber .ui-thumb i,.ui-btn{transition:none}}
`;
let cssInjected = false;
export function injectCss() {
    if (cssInjected) return;
    cssInjected = true;
    document.head.append(h('style', { text: css }));
}

// ---------- Scrubber ----------
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const roundToStep = (v, step, min) => Math.round((v - min) / step) * step + min;
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * @param opts {label, min=0, max=1, step, ticks=9, decimals=0, value, format?(v), onChange?(v)}
 */
export function Scrubber(opts) {
    const { label = 'Value', min = 0, max = 1, ticks = 9, format, onChange } = opts;
    const step = opts.step ?? (max - min) / 100;
    const decimals = opts.decimals ?? (step < 1 ? Math.min(4, Math.ceil(-Math.log10(step))) : 0);
    let value = clamp(opts.value ?? min, min, max);

    const fill = h('div', { class: 'ui-fill' });
    const tickBox = h('div', { class: 'ui-ticks' },
        ...Array.from({ length: Math.max(0, ticks) }, (_, i) => {
            const pos = ((i + 1) / (ticks + 1)) * 100;
            return h('div', { class: 'ui-tick', style: `left:${pos}%` });
        }));
    const thumb = h('div', { class: 'ui-thumb' }, h('i'));
    const valEl = h('span', { class: 'ui-val' });
    const root = h('div', {
        class: 'ui-scrubber', tabIndex: 0, role: 'slider', 'aria-label': label,
        'aria-valuemin': min, 'aria-valuemax': max,
    }, fill, tickBox, thumb, h('span', { class: 'ui-label', text: label }), valEl);

    // Значение справа занимает место: бегунок ходит по треку минус эту зону, чтобы не заезжать под цифры
    const VAL_W = 64;
    const trackW = () => Math.max(1, root.clientWidth - VAL_W);
    const pct = () => ((value - min) / (max - min)) * 100;
    const render = () => {
        const p = pct();
        const w = trackW();
        fill.style.width = (p / 100) * w + 'px';
        thumb.style.left = (p / 100) * w + 'px';
        valEl.textContent = format ? format(value) : value.toFixed(decimals);
        root.setAttribute('aria-valuenow', String(Number(value.toFixed(decimals))));
    };
    window.addEventListener('resize', render);
    render();
    // Контрол мог создаться в свёрнутой группе (ширина 0) — перерисовываем, когда он получает размер
    if (typeof ResizeObserver !== 'undefined') {
        let lastW = root.clientWidth;
        new ResizeObserver(() => { if (root.clientWidth !== lastW) { lastW = root.clientWidth; render(); } }).observe(root);
    } else requestAnimationFrame(render);

    const listeners = new Set();
    const setValue = (v, fire = true) => {
        const next = clamp(roundToStep(v, step, min), min, max);
        if (next === value) return;
        value = next;
        render();
        if (fire) listeners.forEach(fn => fn(value));
    };

    const fromPointer = (clientX) => {
        const r = root.getBoundingClientRect();
        return min + clamp((clientX - r.left) / trackW(), 0, 1) * (max - min);
    };
    let dragging = false, downX = 0;
    root.addEventListener('pointerdown', (e) => {
        if (e.target.tagName === 'INPUT') return;
        if (reduceMotion()) root.classList.add('ui-drag');
        dragging = true; downX = e.clientX;
        root.setPointerCapture(e.pointerId);
        root.classList.add('ui-active');
        setValue(fromPointer(e.clientX));
        e.preventDefault();
    });
    root.addEventListener('pointermove', (e) => { if (dragging) setValue(fromPointer(e.clientX)); });
    const end = () => { dragging = false; root.classList.remove('ui-active', 'ui-drag'); };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    root.addEventListener('pointerenter', () => root.classList.add('ui-active'));
    root.addEventListener('pointerleave', () => { if (!dragging) root.classList.remove('ui-active'); });

    // Клавиатура: стрелки, Home/End; Enter — ввод числа
    root.addEventListener('keydown', (e) => {
        let next;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = value + step;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = value - step;
        else if (e.key === 'Home') next = min;
        else if (e.key === 'End') next = max;
        else if (e.key === 'Enter') { beginEdit(); e.preventDefault(); return; }
        else return;
        e.preventDefault();
        setValue(next);
    });

    // Двойной клик по значению — ввод с клавиатуры
    function beginEdit() {
        const input = h('input', { type: 'number', min, max, step, value: value.toFixed(decimals) });
        root.append(input);
        input.focus(); input.select();
        let closed = false;
        const done = (apply) => {
            if (closed) return; closed = true;
            if (apply) { const v = parseFloat(input.value); if (!isNaN(v)) setValue(v); }
            input.remove();
            root.focus();
        };
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') done(true);
            else if (e.key === 'Escape') done(false);
            e.stopPropagation();
        });
        input.addEventListener('blur', () => done(true));
    }
    valEl.style.pointerEvents = 'auto';
    valEl.addEventListener('dblclick', beginEdit);

    if (onChange) listeners.add(onChange);
    return { el: root, get: () => value, set: (v) => setValue(v, false), onChange: (fn) => listeners.add(fn) };
}

// ---------- Button / Toggle ----------
export function Button(label, onClick) {
    const dot = h('span', { class: 'ui-dot', style: 'display:none' });
    const text = h('span', { text: label });
    const root = h('button', { class: 'ui-btn', type: 'button', onclick: onClick }, dot, text);
    return {
        el: root,
        setLabel: (l) => { text.textContent = l; },
        show: (v = true) => { root.style.display = v ? '' : 'none'; },
        onClick: (fn) => root.addEventListener('click', fn),
    };
}

// Переключатель: кнопка с точкой-индикатором (вкл — зелёная)
export function Toggle(label, checked, onChange) {
    const dot = h('span', { class: 'ui-dot' });
    const text = h('span', { text: label });
    const root = h('button', { class: 'ui-btn', type: 'button', role: 'switch' }, dot, text);
    let value = !!checked;
    const render = () => { root.classList.toggle('ui-on', value); root.setAttribute('aria-checked', String(value)); };
    render();
    root.addEventListener('click', () => { value = !value; render(); onChange?.(value); });
    return { el: root, get: () => value, set: (v) => { value = !!v; render(); } };
}

// ---------- Select: свой дропдаун с поиском (нативный <select> не используется) ----------
export function Select(label, options, value, onChange) {
    let opts = [], current = value ?? '', open = false, hl = -1;
    const textEl = h('span', { class: 'ui-sel-text' });
    const btn = h('button', { class: 'ui-btn ui-select-btn', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label },
        textEl, h('span', { class: 'ui-sel-chev', text: '▾' }));
    const search = h('input', { class: 'ui-sel-search', type: 'text', placeholder: 'Поиск…', 'aria-label': 'Поиск: ' + label });
    const list = h('div', { class: 'ui-sel-list', role: 'listbox' });
    // Поповер живёт в body, чтобы не обрезался прокруткой панели
    const pop = h('div', { class: 'ui-sel-pop' }, search, list);
    const root = h('div', { class: 'ui-select ui-row' }, btn);

    const currentLabel = () => opts.find(o => o.value === current)?.label ?? '';
    const renderValue = () => { textEl.textContent = currentLabel(); btn.title = currentLabel(); };
    const matches = () => {
        const q = search.value.trim().toLowerCase();
        return q ? opts.filter(o => o.label.toLowerCase().includes(q) || String(o.value).toLowerCase().includes(q)) : opts;
    };
    // Подсветка при наведении не должна пересобирать список: replaceChildren уничтожает вариант
    // до того, как сработает click, и выбор «не применяется»
    const setHl = (i) => {
        if (i === hl) return;
        list.querySelector('.ui-hl')?.classList.remove('ui-hl');
        hl = i;
        list.children[i]?.classList.add('ui-hl');
        list.querySelector('.ui-hl')?.scrollIntoView({ block: 'nearest' });
    };
    const renderList = () => {
        const m = matches();
        hl = Math.min(hl, m.length - 1);
        if (hl < 0 && m.length) hl = 0;
        list.replaceChildren(...(m.length ? m.map((o, i) => h('div', {
            class: 'ui-sel-opt' + (i === hl ? ' ui-hl' : '') + (o.value === current ? ' ui-cur' : ''),
            role: 'option', 'aria-selected': String(o.value === current), text: o.label,
            onpointerenter: () => setHl(i),
            onclick: () => choose(o.value),
        })) : [h('div', { class: 'ui-sel-empty', text: 'Ничего не найдено' })]));
        list.querySelector('.ui-hl')?.scrollIntoView({ block: 'nearest' });
    };
    const setOptions = (listIn) => {
        opts = listIn.map(o => (typeof o === 'object' ? o : { value: o, label: String(o) }));
        if (!opts.some(o => o.value === current)) current = opts[0]?.value ?? '';
        renderValue();
        if (open) renderList();
    };
    const position = () => {
        const r = btn.getBoundingClientRect();
        const gap = 4, vh = window.innerHeight;
        pop.style.maxHeight = '';
        pop.style.left = r.left + 'px';
        pop.style.width = r.width + 'px';
        // Внизу не хватает места (нижние панели) — раскрываем вверх; высоту ограничиваем доступным пространством,
        // иначе варианты уходят за экран и их невозможно кликнуть
        const below = vh - r.bottom - gap, above = r.top - gap;
        const up = pop.offsetHeight > below && above > below;
        const room = Math.max(up ? above : below, 80);
        pop.style.maxHeight = room + 'px';
        pop.style.top = (up ? Math.max(0, r.top - gap - Math.min(pop.offsetHeight, room)) : r.bottom + gap) + 'px';
    };
    const openPop = () => {
        if (open) return;
        open = true; root.classList.add('ui-open'); btn.setAttribute('aria-expanded', 'true');
        search.value = ''; search.hidden = opts.length <= 8; // поиск нужен только длинным спискам (инструментов)
        hl = Math.max(0, opts.findIndex(o => o.value === current));
        document.body.append(pop);
        position(); renderList();
        if (!search.hidden) search.focus();
        window.addEventListener('resize', position);
        window.addEventListener('scroll', position, true);
        document.addEventListener('pointerdown', outside, true);
    };
    const closePop = (focusBack = false) => {
        if (!open) return;
        open = false; root.classList.remove('ui-open'); btn.setAttribute('aria-expanded', 'false');
        pop.remove();
        window.removeEventListener('resize', position);
        window.removeEventListener('scroll', position, true);
        document.removeEventListener('pointerdown', outside, true);
        if (focusBack) btn.focus();
    };
    const outside = (e) => { if (!pop.contains(e.target) && !btn.contains(e.target)) closePop(); };
    const choose = (v) => {
        closePop(true);
        if (v === current) return;
        current = v; renderValue(); onChange?.(v);
    };

    btn.addEventListener('click', () => (open ? closePop(true) : openPop()));
    const listKeys = (e) => {
        const m = matches();
        if (e.key === 'ArrowDown') { e.preventDefault(); hl = Math.min(m.length - 1, hl + 1); renderList(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); hl = Math.max(0, hl - 1); renderList(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (m[hl]) choose(m[hl].value); }
        else if (e.key === 'Escape') { e.preventDefault(); closePop(true); }
    };
    // Без поля поиска (короткий список) фокус остаётся на кнопке — навигация стрелками работает оттуда
    btn.addEventListener('keydown', (e) => {
        if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter')) { e.preventDefault(); openPop(); return; }
        if (open && search.hidden) listKeys(e);
    });
    search.addEventListener('input', () => { hl = -1; renderList(); });
    search.addEventListener('keydown', listKeys);

    setOptions(options);
    return {
        el: root,
        get: () => current,
        set: (v) => { current = v; renderValue(); }, // программно: без вызова onChange
        setOptions,
        open: openPop,
    };
}

// ---------- Поле «только чтение» (значение обновляется извне) ----------
export function ReadOnly(label, getValue, format) {
    const valEl = h('span', { class: 'ui-val' });
    const root = h('div', { class: 'ui-readonly ui-row' }, h('span', { text: label }), valEl);
    const set = (v) => { valEl.textContent = format ? format(v) : String(v); };
    set(getValue());
    if (typeof requestAnimationFrame === 'function') {
        let last = getValue();
        (function tick() { const v = getValue(); if (v !== last) { last = v; set(v); } requestAnimationFrame(tick); })();
    }
    return { el: root, set };
}

// ---------- Sidebar (Stack): колонка-сайдбар из панелей ----------
// Между соседними панелями — ресайзер высоты; на внутренней кромке — ручка ширины.
// Высоты и ширина запоминаются (localStorage), двойной клик — сброс к стандарту.
// Stack(...panels) — правая колонка; Stack({ side:'left', minWidth, maxWidth }, ...panels) — левая.
export function Stack(...panels) {
    const opts = panels[0] && !panels[0].el ? panels.shift() : {};
    const side = opts.side === 'left' ? 'left' : 'right';
    const n = panels.length;
    const col = h('div', { class: 'ui-col ui-col-' + side });
    const MIN = 70, RES = 14;
    // По умолчанию — поровну между всеми панелями (последняя занимает остаток)
    const defaults = panels.map(() => 1 / n);
    const clampH = (hgt) => Math.max(MIN, Math.min(hgt, col.clientHeight - MIN * (n - 1) - RES * (n - 1)));
    const heights = [];
    const appliers = [];
    const makeResizer = (above, i) => {
        // Новый ключ: старые (считанные до раскладки) значения игнорируются
        const key = 'ui-split2:' + side + ':' + i;
        const resizer = h('div', { class: 'ui-resize', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Разделитель панелей', title: 'Тянуть, чтобы изменить высоту' });
        const apply = (hgt, save = false) => {
            // hgt undefined → пересчитать от текущей/сохранённой высоты (после раскладки или ресайза окна)
            const raw = hgt ?? heights[i] ?? (col.clientHeight * defaults[i]);
            const v = clampH(raw);
            heights[i] = v;
            above.el.style.flex = '0 0 ' + v + 'px';
            if (save) try { localStorage.setItem(key, String(v)); } catch (e) { /* приватный режим */ }
        };
        const saved = Number(localStorage.getItem(key));
        heights[i] = saved > 0 ? saved : null;
        appliers.push(apply);
        // Намеренно не применяем здесь: колонка ещё не в DOM (высота 0) — применим после вставки
        let startY = 0, startH = 0;
        resizer.addEventListener('pointerdown', (e) => {
            e.preventDefault(); resizer.setPointerCapture(e.pointerId); resizer.classList.add('ui-active');
            startY = e.clientY; startH = above.el.getBoundingClientRect().height;
        });
        resizer.addEventListener('pointermove', (e) => { if (resizer.hasPointerCapture(e.pointerId)) apply(startH + e.clientY - startY); });
        resizer.addEventListener('pointerup', (e) => {
            if (!resizer.hasPointerCapture(e.pointerId)) return;
            resizer.releasePointerCapture(e.pointerId); resizer.classList.remove('ui-active');
            apply(startH + e.clientY - startY, true);
        });
        resizer.addEventListener('dblclick', () => { try { localStorage.removeItem(key); } catch (e) { /* */ } heights[i] = null; apply(); });
        window.addEventListener('resize', () => apply());
        return resizer;
    };
    panels.forEach((p, i) => {
        // Последняя панель всегда занимает остаток колонки (ui-bottom): при единственной панели
        // класс ui-top (flex:0 0 auto) схлопывает тело (flex-basis:0, min-height:0) в ноль
        p.el.classList.add(i === n - 1 ? 'ui-bottom' : i === 0 ? 'ui-top' : 'ui-mid');
        col.append(p.el);
        if (i < n - 1) col.append(makeResizer(p, i));
    });

    // ---- Ширина колонки ----
    const MINW = opts.minWidth ?? 180, MAXW = opts.maxWidth ?? 520;
    const DEF_W = side === 'left' ? 220 : 300;
    const wKey = 'ui-side-w:' + side;
    const handle = h('div', { class: 'ui-resize-w ui-resize-w-' + side, role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Ширина панели', title: 'Тянуть, чтобы изменить ширину' });
    const savedW = Number(localStorage.getItem(wKey));
    const applyW = (w, save = false) => {
        const v = Math.max(MINW, Math.min(Math.round(w ?? savedW ?? 0) || DEF_W, MAXW));
        col.style.width = v + 'px';
        if (save) try { localStorage.setItem(wKey, String(v)); } catch (e) { /* приватный режим */ }
        // рулон и высоты секций пересчитываются по фактической ширине колонок
        window.dispatchEvent(new Event('resize'));
    };
    // Левая колонка: ручка на правой кромке — мышь вправо = шире; правая: ручка на левой кромке — мышь влево = шире
    const delta = (x) => (side === 'left' ? x - startX : startX - x);
    let startX = 0, startW = 0;
    handle.addEventListener('pointerdown', (e) => {
        e.preventDefault(); handle.setPointerCapture(e.pointerId); handle.classList.add('ui-active');
        startX = e.clientX; startW = col.getBoundingClientRect().width;
    });
    handle.addEventListener('pointermove', (e) => {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        applyW(startW + delta(e.clientX));
    });
    const endW = (e) => {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        handle.releasePointerCapture(e.pointerId); handle.classList.remove('ui-active');
        applyW(startW + delta(e.clientX), true);
    };
    handle.addEventListener('pointerup', endW); handle.addEventListener('pointercancel', endW);
    handle.addEventListener('dblclick', () => { try { localStorage.removeItem(wKey); } catch (e) { /* */ } applyW(DEF_W, true); });
    handle.addEventListener('keydown', (e) => {
        const d = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
        if (!d) return;
        e.preventDefault(); applyW(col.getBoundingClientRect().width + d, true);
    });
    col.append(handle);

    document.body.append(col);
    // Высоты считались до раскладки (колонка ещё не в DOM, высота 0) — пересчитываем после вставки
    applyW();
    requestAnimationFrame(() => appliers.forEach(fn => fn()));
    return col;
}

// ---------- Panel: прокручиваемая колонка; группы сворачиваются кликом по заголовку ----------
export function Panel(title = 'Controls', className = '') {
    injectCss();
    const body = h('div', { class: 'ui-panel-body' });
    let container = body; // текущая секция: контролы добавляются в последнюю созданную группу
    const root = h('div', { class: 'ui-panel' + (className ? ' ' + className : '') },
        h('div', { class: 'ui-panel-head' }, h('span', { text: title })),
        body);
    document.body.append(root);

    const panel = {
        el: root,
        // Группа: заголовок-кнопка сворачивает/разворачивает свои пункты; состояние запоминается
        group(name, open = true) {
            const saved = localStorage.getItem('ui-group:' + name);
            const isOpen = saved === null ? open : saved === '1';
            const content = h('div', { class: 'ui-group-body' });
            const chev = h('span', { class: 'ui-chev', text: '▾' });
            const head = h('button', { class: 'ui-group-head', type: 'button', 'aria-expanded': String(isOpen) }, chev, h('span', { text: name }));
            const section = h('div', { class: 'ui-group' + (isOpen ? '' : ' ui-closed') }, head, content);
            head.addEventListener('click', () => {
                const closed = section.classList.toggle('ui-closed');
                head.setAttribute('aria-expanded', String(!closed));
                try { localStorage.setItem('ui-group:' + name, closed ? '0' : '1'); } catch (e) { /* приватный режим */ }
            });
            body.append(section);
            container = content;
            return section;
        },
        add(node) { container.append(node); return node; },
        scrubber(opts) { const c = Scrubber(opts); container.append(c.el); return c; },
        button(label, onClick) { const b = Button(label, onClick); container.append(b.el); return b; },
        toggle(label, checked, onChange) { const t = Toggle(label, checked, onChange); container.append(t.el); return t; },
        select(label, options, value, onChange) { const s = Select(label, options, value, onChange); container.append(s.el); return s; },
        readonly(label, getValue, format) { const r = ReadOnly(label, getValue, format); container.append(r.el); return r; },
        dial(item) { const d = Dial(item); container.append(d.el); return d; },
        dials(items, opts = {}) { const g = Dials(items, opts); container.append(g.el); return g; },
        faders(items, opts = {}) { const f = Faders(items, opts); container.append(f.el); return f; },
        dials(items, opts = {}) { const g = Dials(items, opts); container.append(g.el); return g; },
    };
    return panel;
}

// ---------- Dial: вертушка с защёлками (порт Detent Dial, Kokonut UI, MIT) ----------
// Обход 270° (от 7:30 до 4:30), притяжение к ближайшей зарубке, пружинная доводка,
// инерция при «броске», клавиатура, двойной клик — сброс к defaultValue.
const DIAL_SWEEP = 270, DIAL_START = -135, DIAL_OVERSHOOT = 16, DIAL_DETENT = 0.65;
const DIAL_MAX_TICKS = 9, DIAL_WAVE_H = 0, DIAL_WAVE_W = 12, DIAL_DEAD = 12;
const DIAL_FLICK = 0.4, DIAL_WINDOW = 80, DIAL_COAST = 0.3;
const dialDamp = (d, max) => max * (1 - Math.exp(-d / max));
const dialClamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dialSnap = (v, min, step) => Number((Math.round((v - min) / step) * step + min).toFixed(10));
const dialPolar = (cx, r, a) => ({ x: cx + r * Math.sin(a * Math.PI / 180), y: cx - r * Math.cos(a * Math.PI / 180) });
const dialAngle = (e, r) => ({ a: Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180 / Math.PI,
    d: Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) });

export function Dial({ label = '', min = -24, max = 24, step = 1, value: valueProp = 0, defaultValue, onChange, format = (v) => v + " dB", size = 64 }) {
    const range = max - min;
    const def = dialClamp(defaultValue ?? valueProp, min, max);
    let value = dialClamp(valueProp, min, max), raw = value, committed = value;
    const c = size / 2, outer = c - 3, knobSize = Math.round(size * 0.62);
    const tickCount = Math.max(1, Math.min(Math.round(range / step), DIAL_MAX_TICKS));
    const ticks = [];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`); svg.setAttribute('aria-hidden', 'true');
    for (let i = 0; i <= tickCount; i++) {
        const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        l.setAttribute('class', 'ui-dl-line'); l.setAttribute('stroke-linecap', 'round');
        svg.append(l); ticks.push(l);
    }
    const ind = h('div', { class: 'ui-dial-ind' }, h('i'));
    const nameEl = h('span', { class: 'ui-dial-name', text: label });
    const valEl = h('span', { class: 'ui-dial-val' });
    const knob = h('div', { class: 'ui-dial-knob', role: 'slider', tabIndex: 0, 'aria-label': label,
        'aria-valuemin': min, 'aria-valuemax': max, style: `width:${knobSize}px;height:${knobSize}px` }, ind, nameEl, valEl);
    const minEl = h('span', { class: 'ui-dial-min', text: format(min) }), maxEl = h('span', { class: 'ui-dial-max', text: format(max) });
    const root = h('div', { class: 'ui-dial', style: `width:${size}px;height:${size}px` }, svg, minEl, maxEl, knob);
    const p1 = dialPolar(c, outer + 6, DIAL_START - 20), p2 = dialPolar(c, outer + 6, DIAL_START + DIAL_SWEEP + 20);
    minEl.style.left = p1.x + 'px'; minEl.style.top = p1.y + 'px'; maxEl.style.left = p2.x + 'px'; maxEl.style.top = p2.y + 'px';

    const degPer = range === 0 ? 0 : DIAL_SWEEP / range;
    const rotationOf = (r) => r < min ? DIAL_START - dialDamp((min - r) * degPer, DIAL_OVERSHOOT)
        : r > max ? DIAL_START + DIAL_SWEEP + dialDamp((r - max) * degPer, DIAL_OVERSHOOT)
        : DIAL_START + ((dialSnap(r, min, step) + (r - dialSnap(r, min, step)) * (1 - DIAL_DETENT)) - min) * degPer;
    const tickLen = (i, angle) => {
        const a = DIAL_START + (i / tickCount) * DIAL_SWEEP;
        const anchor = i === 0 || i === tickCount || i * 2 === tickCount, major = i % 5 === 0;
        const base = anchor ? 11 : major ? 8 : 5;
        const d = (a - angle) / DIAL_WAVE_W;
        return Math.round((base + DIAL_WAVE_H * Math.exp(-d * d)) * 10) / 10;
    };
    const lit = Math.round(((value - min) / (range || 1)) * tickCount);
    const render = (angle) => {
        ind.style.transform = `rotate(${angle}deg)`;
        for (let i = 0; i <= tickCount; i++) {
            const len = tickLen(i, angle), l = ticks[i];
            const a = dialPolar(c, outer - len, DIAL_START + (i / tickCount) * DIAL_SWEEP), b = dialPolar(c, outer, DIAL_START + (i / tickCount) * DIAL_SWEEP);
            l.setAttribute('x1', a.x); l.setAttribute('y1', a.y); l.setAttribute('x2', b.x); l.setAttribute('y2', b.y);
            l.setAttribute('stroke-width', i === lit ? 2 : 1.5);
            l.classList.toggle('ui-cur', i === lit); l.classList.toggle('ui-lit', i <= lit);
        }
        valEl.textContent = format(value);
        knob.setAttribute('aria-valuenow', String(value)); knob.setAttribute('aria-valuetext', format(value));
    };
    const commit = (r) => {
        const next = dialClamp(dialSnap(r, min, step), min, max);
        if (next === committed) return;
        committed = next; value = next; onChange?.(value);
    };
    let raf = 0, anim = null;
    const frame = () => {
        raf = 0;
        if (anim) { anim.t += anim.dt; const { x, v } = anim; const k = 140, dmp = 24, dt = anim.dt; const a = -k * (x - anim.target) - dmp * v; anim.v = v + a * dt; anim.x = x + anim.v * dt; raw = anim.x;
            if (Math.abs(anim.x - anim.target) < 0.005 && Math.abs(anim.v) < 0.01) { raw = anim.target; anim = null; } }
        commit(raw); render(rotationOf(raw));
        if (anim) raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const settleTo = (target, velocity = 0) => { anim = { x: raw, v: velocity, target, dt: 1 / 60 }; kick(); };
    const setRaw = (v) => { anim = null; raw = v; kick(); };
    const setValue = (v, fire = true) => {
        anim = null; const next = dialClamp(dialSnap(v, min, step), min, max); raw = next; committed = next; value = next;
        if (fire) onChange?.(value); kick();
    };
    const stepBy = (delta) => setValue(committed + delta);

    let drag = null;
    knob.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const rect = knob.getBoundingClientRect(); const { a } = dialAngle(e, rect);
        anim = null; knob.setPointerCapture(e.pointerId); root.classList.add('ui-grab');
        drag = { id: e.pointerId, rect, lastAngle: a, samples: [{ t: e.timeStamp, v: raw }] }; e.preventDefault();
    });
    knob.addEventListener('pointermove', (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        const { a, d } = dialAngle(e, drag.rect);
        if (d < DIAL_DEAD) { drag.lastAngle = a; return; }
        let delta = a - drag.lastAngle; if (delta > 180) delta -= 360; else if (delta < -180) delta += 360;
        drag.lastAngle = a; raw += (delta / DIAL_SWEEP) * range; drag.samples.push({ t: e.timeStamp, v: raw });
        while (drag.samples.length > 2 && e.timeStamp - drag.samples[0].t > DIAL_WINDOW) drag.samples.shift();
        commit(raw); kick();
    });
    const up = (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        knob.classList.remove('ui-grab'); root.classList.remove('ui-grab');
        const first = drag.samples[0], last = drag.samples[drag.samples.length - 1] ?? first;
        const elapsed = (last.t - first.t) / 1000, paused = e.timeStamp - last.t > DIAL_WINDOW;
        const velocity = elapsed > 0 && !paused ? (last.v - first.v) / elapsed : 0;
        drag = null;
        const pos = raw, inB = pos >= min && pos <= max;
        if (!inB || Math.abs(velocity) < range * DIAL_FLICK) { settleTo(dialClamp(dialSnap(pos, min, step), min, max)); return; }
        settleTo(dialClamp(dialSnap(pos + velocity * DIAL_COAST, min, step), min, max), velocity);
    };
    knob.addEventListener('pointerup', up); knob.addEventListener('pointercancel', up); knob.addEventListener('lostpointercapture', up);
    knob.addEventListener('dblclick', () => setValue(def));
    knob.addEventListener('keydown', (e) => {
        const big = Math.max(step, dialSnap(range / 10, 0, step));
        const steps = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big, Home: min - committed, End: max - committed, Enter: def - committed };
        if (!(e.key in steps)) return;
        e.preventDefault(); e.stopPropagation(); stepBy(steps[e.key]);
    });
    // Колесо — только когда вертушка в фокусе
    let acc = 0;
    knob.addEventListener('wheel', (e) => {
        if (document.activeElement !== knob) return;
        e.preventDefault(); acc += e.deltaY;
        while (Math.abs(acc) >= 40) { const s = Math.sign(acc); acc -= s * 40; stepBy(-s * step); }
    }, { passive: false });
    render(rotationOf(raw));
    return { el: root, get: () => value, set: (v) => setValue(v, false) };
}

// Сетка вертушек; set(i, v) — синхронизация с внешним контроллером без onChange
export function Dials(items, opts = {}) {
    const dials = items.map((it) => Dial({ ...it, size: opts.size ?? 64 }));
    const root = h('div', { class: 'ui-dials', style: opts.cols ? `grid-template-columns:repeat(${opts.cols},1fr)` : '' }, ...dials.map(d => d.el));
    return { el: root, set: (i, v) => dials[i]?.set(v), get: (i) => dials[i]?.get() };
}

// ---------- Faders: банк вертикальных фейдеров (зеркало контроллера) ----------
// items: [{ label, value, onChange }]; шкала −24…+24 dB, 0 dB — риска по центру.
export function Faders(items, opts = {}) {
    const min = -24, max = 24;
    const format = opts.format ?? ((v) => (v > 0 ? '+' : '') + v + ' dB');
    const tracks = [];
    const cols = items.map((it, i) => {
        const fill = h('div', { class: 'ui-fl-fill' }), thumb = h('div', { class: 'ui-fl-thumb' });
        const track = h('div', { class: 'ui-fader', tabIndex: 0, role: 'slider', 'aria-label': it.label,
            'aria-valuemin': min, 'aria-valuemax': max }, fill, h('i', { class: 'ui-fl-zero' }), thumb);
        const valEl = h('span', { class: 'ui-fl-val' });
        const col = h('div', { class: 'ui-fader-col' }, h('span', { class: 'ui-fl-num', text: String(i + 1) }), track,
            h('span', { class: 'ui-fl-name', text: it.label }), valEl);
        let value = it.value;
        const render = () => {
            const p = ((value - min) / (max - min)) * 100;
            fill.style.height = p + '%'; thumb.style.bottom = p + '%';
            valEl.textContent = format(value); track.setAttribute('aria-valuenow', String(value));
        };
        const setValue = (v, fire = true) => {
            const next = Math.min(max, Math.max(min, Math.round(v)));
            if (next === value) return;
            value = next; render();
            if (fire) it.onChange?.(value);
        };
        const fromPointer = (y) => { const r = track.getBoundingClientRect(); return min + (1 - Math.min(1, Math.max(0, (y - r.top) / r.height))) * (max - min); };
        let dragging = false;
        track.addEventListener('pointerdown', (e) => { dragging = true; track.setPointerCapture(e.pointerId); track.classList.add('ui-active'); setValue(fromPointer(e.clientY)); e.preventDefault(); });
        track.addEventListener('pointermove', (e) => { if (dragging) setValue(fromPointer(e.clientY)); });
        const end = () => { dragging = false; track.classList.remove('ui-active'); };
        track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
        track.addEventListener('dblclick', () => setValue(0));
        track.addEventListener('keydown', (e) => {
            const steps = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 6, PageDown: -6, Home: min - value, End: max - value, Enter: -value };
            if (!(e.key in steps)) return;
            e.preventDefault(); e.stopPropagation(); setValue(value + steps[e.key]);
        });
        render(); tracks.push({ setValue });
        return col;
    });
    return { el: h('div', { class: 'ui-faders', style: opts.height ? `height:${opts.height}px` : '' }, ...cols),
        set: (i, v) => tracks[i]?.setValue(v, false), get: (i) => items[i] && undefined };
}
