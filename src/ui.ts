// Собственные контролы в стиле SmoothUI Scrubber (https://smoothui.dev, MIT):
// капсула-бегунок, тик-марки, моноширинное значение справа, spring-анимация на чистом CSS.
// Без React/Tailwind — vanilla TS. Все контролы возвращают объект с set()/get и onChange().

import { readRawSetting, writeRawSetting } from './domain/settings';

// ---------- базовая обёртка ----------
type Attrs = Record<string, unknown>;
const h = (tag: string, attrs: Attrs = {}, ...children: (Node | null | undefined)[]): HTMLElement => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') e.className = String(v);
        else if (k === 'style') e.style.cssText = String(v);
        else if (k === 'text') e.textContent = String(v);
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
        else if (v !== undefined && v !== null) e.setAttribute(k, String(v));
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
};

// Размеры, которые также участвуют в расчётах при перетаскивании.
const DEFAULT_PANEL_WIDTH = 300;
const PANEL_SPLITTER_SIZE = 14;

const css = `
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

  /* Размеры панелей и контролов */
  --panel-width:${DEFAULT_PANEL_WIDTH}px;
  --panel-edge-inset:10px;
  --panel-splitter-size:${PANEL_SPLITTER_SIZE}px;
  --control-height:36px;
  --compact-control-height:30px;
  --track-button-size:22px;
  --status-dot-size:8px;

  /* Отступы и радиусы */
  --space-2xs:2px;
  --space-xs:4px;
  --space-sm:6px;
  --space-md:8px;
  --space-lg:10px;
  --space-xl:12px;
  --radius-xs:2px;
  --radius-sm:4px;
  --radius-md:6px;
  --radius-control:8px;
  --radius-popover:10px;
  --radius-panel:12px;
  --radius-pill:999px;

  /* Состояния дорожек и действий */
  --playback-active-bg:#4ade80;
  --playback-active-text:#0b0d12;
  --track-action-hover-bg:rgba(255,255,255,.08);
  --recording-color:#ff4a4a;
  --recording-glow:rgba(255,60,60,.8);
  --recording-button-text:#ff6b6b;
  --recording-button-border:rgba(255,80,80,.5);
  --danger-text:#ff8a8a;
}
body{margin:0;background:var(--bg-page)}
.ui-panel{position:fixed;top:var(--panel-edge-inset);right:var(--panel-edge-inset);bottom:auto;max-height:58vh;width:var(--panel-width);z-index:1001;display:flex;flex-direction:column;
  background:var(--bg-panel);border:1px solid var(--line);border-radius:var(--radius-panel);box-shadow:var(--shadow);overflow:hidden;
  color:var(--text);font:13px/1.3 -apple-system,"Helvetica Neue",Arial,sans-serif}
.ui-panel-head{display:flex;align-items:center;justify-content:space-between;padding:var(--space-lg) var(--space-xl);border-bottom:1px solid var(--line);
  font-weight:600;letter-spacing:.02em}
/* Единый вертикальный ритм панели: отступ задаёт само тело панели, а не отдельные контейнеры.
   Любой контрол (Scrubber, Toggle, Button, группа, кастомный блок) получает одинаковый зазор. */
.ui-panel-body{display:flex;flex-direction:column;gap:var(--space-md);overflow-y:auto;padding:var(--space-md) var(--space-xl) 14px;scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.ui-panel-body > *{flex:0 0 auto;margin-top:0;margin-bottom:0}
/* Колонка панелей с ресайзерами между ними */
.ui-col{position:fixed;top:var(--panel-edge-inset);right:var(--panel-edge-inset);bottom:var(--panel-edge-inset);width:var(--panel-width);z-index:1001;display:flex;flex-direction:column}
.ui-col .ui-panel{position:static;max-height:none;min-height:0;width:auto;box-shadow:none}
.ui-col .ui-panel.ui-top{flex:0 0 auto}
.ui-col .ui-panel.ui-bottom{flex:1 1 0}
.ui-col .ui-panel.ui-mid{flex:0 0 auto}
.ui-col .ui-panel-body{flex:1 1 0;min-height:0}
.ui-resize{flex:0 0 var(--panel-splitter-size);margin:0;cursor:row-resize;display:flex;align-items:center;justify-content:center;touch-action:none;z-index:2}
.ui-resize:before{content:"";width:40px;height:3px;border-radius:var(--radius-xs);background:var(--line);transition:background 150ms}
.ui-resize:hover:before,.ui-resize.ui-active:before{background:var(--accent)}
/* Группа не липкая: при прокрутке ничего не наезжает на соседние контролы */
.ui-group{margin-top:var(--space-2xs);margin-bottom:0}
.ui-group-head{display:flex;align-items:center;gap:var(--space-sm);width:100%;padding:7px 0 5px;background:none;border:0;color:var(--muted);
  font:600 10px -apple-system,Arial,sans-serif;letter-spacing:.15em;text-transform:uppercase;cursor:pointer;text-align:left;transition:color 150ms}
.ui-group-head:hover{color:var(--text)}
.ui-group-head .ui-chev{display:inline-block;transition:transform 200ms cubic-bezier(.34,1.56,.64,1);font-size:9px}
.ui-group.ui-closed .ui-chev{transform:rotate(-90deg)}
.ui-group-body{display:flex;flex-direction:column;gap:var(--space-md);padding:var(--space-xs) 0 var(--space-2xs)}
.ui-group.ui-closed .ui-group-body{display:none}
.ui-row{margin:var(--space-sm) 0}
.ui-hide-btn{position:fixed;top:var(--panel-edge-inset);right:var(--panel-edge-inset);z-index:1001;background:var(--bg-panel);border:1px solid var(--line);border-radius:var(--radius-popover);
  color:var(--text);padding:var(--space-lg) var(--space-xl);cursor:pointer;font:600 12px -apple-system,Arial,sans-serif}
.ui-icon{cursor:pointer;color:var(--muted);font-size:14px;line-height:1;padding:0 var(--space-2xs);background:none;border:0}
.ui-icon:hover{color:var(--text)}

/* Scrubber */
.ui-scrubber{position:relative;height:var(--control-height);border-radius:var(--radius-control);background:var(--bg-control);overflow:hidden;cursor:pointer;
  user-select:none;touch-action:none;outline:none;transition:background 150ms}
.ui-scrubber:hover{background:var(--bg-hover)}
.ui-scrubber:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ui-scrubber .ui-fill{position:absolute;top:0;bottom:0;left:0;background:var(--fill);border-radius:var(--radius-control);
  transition:width 150ms cubic-bezier(.23,1,.32,1)}
.ui-scrubber .ui-ticks{position:absolute;inset:0;pointer-events:none}
.ui-scrubber .ui-tick{position:absolute;top:50%;width:1px;height:6px;border-radius:var(--radius-pill);background:var(--tick);
  transform:translate(-50%,-50%)}
.ui-scrubber .ui-thumb{position:absolute;top:50%;margin-left:-2px;transform:translateX(-50%) translateY(-50%);z-index:3;
  transition:left 150ms cubic-bezier(.23,1,.32,1)}
.ui-scrubber .ui-thumb i{display:block;width:4px;height:22px;border-radius:var(--radius-pill);background:var(--thumb);
  opacity:.15;transform:scale(.7);transition:transform 250ms cubic-bezier(.34,1.56,.64,1),opacity 250ms}
.ui-scrubber.ui-active .ui-thumb i{opacity:.8;transform:scale(1)}
.ui-scrubber.ui-drag .ui-fill,.ui-scrubber.ui-drag .ui-thumb{transition:none}
.ui-scrubber.ui-collapsed .ui-fill,.ui-scrubber.ui-collapsed .ui-ticks,.ui-scrubber.ui-collapsed .ui-thumb{display:none}
.ui-scrubber .ui-label{position:absolute;left:12px;top:50%;transform:translateY(-50%);font-weight:500;z-index:4;
  pointer-events:none;white-space:nowrap}
.ui-scrubber .ui-val{position:absolute;right:10px;top:50%;transform:translateY(-50%);z-index:4;pointer-events:none;
  font:500 13px ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.ui-scrubber input{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:72px;z-index:5;background:var(--bg-input);
  color:var(--text);border:1px solid var(--accent);border-radius:var(--radius-sm);text-align:right;padding:3px var(--space-sm);outline:none;
  font:500 13px ui-monospace,Menlo,monospace;-moz-appearance:textfield}
.ui-scrubber input::-webkit-outer-spin-button,.ui-scrubber input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}

/* Кнопки, переключатели, селекты, поле «только чтение» */
.ui-btn{display:flex;align-items:center;gap:var(--space-md);width:100%;height:var(--control-height);padding:0 var(--space-xl);border:0;border-radius:var(--radius-control);
  background:var(--bg-control);color:var(--text);font:500 13px -apple-system,Arial,sans-serif;cursor:pointer;user-select:none;text-align:left;
  transition:background 150ms,transform 150ms cubic-bezier(.34,1.56,.64,1)}
.ui-btn:hover{background:var(--bg-hover)}
.ui-btn:active{transform:scale(.985)}
.ui-btn.ui-on{background:var(--accent-soft);color:var(--accent)}
.ui-btn .ui-dot{width:var(--status-dot-size);height:var(--status-dot-size);border-radius:var(--radius-pill);background:var(--dim);transition:background 150ms,box-shadow 150ms}
.ui-btn.ui-on .ui-dot{background:var(--accent);box-shadow:0 0 8px var(--accent)}
.ui-select .ui-select-btn{justify-content:space-between}
.ui-sel-chev{margin-left:auto;color:var(--muted);font-size:11px;transition:transform 200ms cubic-bezier(.34,1.56,.64,1)}
.ui-select.ui-open .ui-sel-chev{transform:rotate(180deg)}
.ui-sel-pop{position:fixed;z-index:1003;display:flex;flex-direction:column;background:var(--bg-panel);color:var(--text);font:500 13px -apple-system,Arial,sans-serif;border:1px solid var(--line);border-radius:var(--radius-popover);
  box-shadow:var(--shadow);overflow:hidden;min-width:220px}
.ui-select-inline{display:flex;flex-direction:column;gap:var(--space-sm)}
.ui-select-inline .ui-sel-search{margin:0}
.ui-select-inline .ui-sel-list{max-height:220px;border:1px solid var(--line);border-radius:var(--radius-control);background:var(--bg-control)}
.ui-sel-search[hidden]{display:none}
.ui-sel-search{margin:var(--space-md);padding:var(--space-md) var(--space-lg);border:1px solid var(--line);border-radius:var(--radius-control);background:var(--bg-control);color:var(--text);
  font:500 13px -apple-system,Arial,sans-serif;outline:none;transition:border-color 150ms}
.ui-sel-search:hover{border-color:var(--line-strong)}
.ui-sel-search:focus{border-color:var(--accent)}
.ui-sel-list{max-height:260px;overflow-y:auto;padding:var(--space-xs);scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.ui-sel-opt{height:34px;line-height:34px;padding:0 var(--space-lg);border-radius:var(--radius-md);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background 100ms}
.ui-sel-opt:hover,.ui-sel-opt.ui-hl{background:var(--bg-hover)}
.ui-sel-opt.ui-cur{color:var(--accent)}
.ui-sel-empty{padding:var(--space-sm) var(--space-lg) var(--space-lg);color:var(--muted);font-size:12px}
.ui-readonly{position:relative;height:var(--control-height);border-radius:var(--radius-control);background:var(--bg-control);display:flex;align-items:center;padding:0 var(--space-xl)}
.ui-readonly .ui-val{position:static;margin-left:auto;transform:none;font:500 13px ui-monospace,Menlo,monospace}
/* Левая колонка «Дорожки»: ширина задаётся Sidebar-компонентом */
.ui-col-left{left:var(--panel-edge-inset);right:auto}
/* Строка лупа: кнопки, контролы лупера, мини-полоса */
.ui-layer-btns{display:flex;gap:var(--space-sm)}
.ui-layer-btns > *{flex:1 1 0}
.ui-loop-controls{display:flex;flex-direction:column;gap:var(--space-md)}
.ui-layer-top{width:100%;display:flex;align-items:baseline;gap:var(--space-md)}
.ui-layer-top .ui-layer-dot{align-self:center}
.ui-layer-play{flex:0 0 auto;align-self:center;margin-left:var(--space-md);width:var(--track-button-size);height:var(--track-button-size);border-radius:50%;border:1px solid var(--line-strong);background:transparent;color:var(--text);cursor:pointer;font:600 9px/1 -apple-system,Arial,sans-serif;padding:0;display:inline-flex;align-items:center;justify-content:center;transition:background 120ms,color 120ms}
.ui-layer-play:hover{background:var(--track-action-hover-bg)}
.ui-layer-play-on{background:var(--playback-active-bg);border-color:var(--playback-active-bg);color:var(--playback-active-text)}
.ui-layer-name{flex:1 1 0;min-width:0} /* базис 0: при нехватке места сначала ужимается meta, а не название */
.ui-layer-meta{flex:0 1 auto;min-width:0;font:500 10px ui-monospace,Menlo,monospace;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-loop-bar{display:block;width:100%;height:22px;margin-top:var(--space-2xs)}
.ui-layer-dot-rec{background:var(--recording-color);box-shadow:0 0 6px var(--recording-glow)}
.ui-btn-rec{color:var(--recording-button-text);border-color:var(--recording-button-border)}
/* Заголовки групп дорожек */
.ui-layer-head{display:flex;align-items:center;gap:var(--space-sm);padding:var(--space-sm) var(--space-sm) var(--space-xs) var(--space-xs);border-radius:var(--radius-md);cursor:pointer;user-select:none;outline:none;color:var(--muted)}
.ui-layer-head:hover,.ui-layer-head:focus-visible{background:var(--bg-hover);color:var(--text)}
.ui-layer-chev{width:0;height:0;border-left:5px solid currentColor;border-top:4px solid transparent;border-bottom:4px solid transparent;transition:transform 120ms;transform-origin:2px 4px}
.ui-layer-head-closed .ui-layer-chev{transform:rotate(0)}
.ui-layer-head:not(.ui-layer-head-closed) .ui-layer-chev{transform:rotate(90deg)}
.ui-layer-head-name{flex:1 1 0;min-width:0;font:700 11px -apple-system,Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-layer-head-count{font:600 10px ui-monospace,Menlo,monospace;color:var(--dim)}
.ui-layers-empty-sm{padding:var(--space-xs) var(--space-lg)}
.ui-layer-input{width:100%;min-width:0;height:24px;padding:0 var(--space-sm);border:1px solid var(--accent);border-radius:var(--radius-md);background:var(--bg-panel);color:var(--text);font:600 12px -apple-system,Arial,sans-serif;outline:none}
/* Модалка импорта */
 .ui-imp{position:fixed;inset:0;z-index:3000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);backdrop-filter:blur(2px)}
 .ui-imp[hidden]{display:none}
 /* Модалка живёт в body, вне области действия CSS-переменных темы — у каждого цвета явной фолбэк */
 .ui-imp-box{--t:var(--text,#f2f3f8);--mut:var(--muted,#a3a8b8);--pnl:var(--bg-panel,#17191f);--ctl:var(--bg-control,#1f222b);--ln:var(--line,#2d3039);--lns:var(--line-strong,#474b57);--acc:var(--accent,#4ade80);width:min(520px,92vw);padding:18px;background:var(--pnl);border:1px solid var(--ln);border-radius:14px;box-shadow:0 20px 50px rgba(0,0,0,.5);display:flex;flex-direction:column;gap:var(--space-xl);color:var(--t)}
 .ui-imp-title{font:800 15px -apple-system,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--t)}
 .ui-imp-zone{display:flex;flex-direction:column;align-items:center;gap:var(--space-sm);padding:28px 16px;border:2px dashed var(--lns);border-radius:var(--radius-panel);cursor:pointer;text-align:center;outline:none;transition:border-color 120ms,background 120ms}
 .ui-imp-zone:hover,.ui-imp-zone:focus-visible{border-color:var(--acc);background:rgba(74,222,128,.06)}
 .ui-imp-zone-over{border-color:var(--acc);background:rgba(74,222,128,.12)}
 .ui-imp-zone-busy{opacity:.6;cursor:progress}
 .ui-imp-text{font:700 14px -apple-system,Arial,sans-serif;color:var(--t)}
 .ui-imp-hint{font:500 12px -apple-system,Arial,sans-serif;color:var(--mut)}
 .ui-imp-results{display:flex;flex-direction:column;gap:var(--space-xs);max-height:200px;overflow-y:auto;scrollbar-width:thin}
 .ui-imp-results:empty{display:none}
 .ui-imp-row{display:flex;gap:var(--space-md);font:500 12px ui-monospace,Menlo,monospace;padding:5px var(--space-md);border-radius:var(--radius-md);background:var(--ctl)}
 .ui-imp-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--t);font-weight:700}
 .ui-imp-msg{flex:1 1 0;min-width:0;color:var(--mut)}
 .ui-imp-err .ui-imp-msg{color:var(--danger-text)}
 .ui-imp-close{align-self:flex-end;height:var(--compact-control-height);padding:0 14px;border:1px solid var(--lns);border-radius:var(--radius-control);background:var(--ctl);color:var(--t);cursor:pointer;font:700 12px -apple-system,Arial,sans-serif}
 .ui-imp-close:hover{border-color:var(--acc);color:var(--acc)}
 /* Песня обучения заметно отличается от лупа */
 .ui-song-tag{flex:0 0 auto;display:inline-flex;align-items:center;gap:var(--space-xs);padding:var(--space-2xs) 7px;border-radius:var(--radius-pill);background:rgba(96,165,250,.16);border:1px solid rgba(96,165,250,.45);color:#93c5fd;font:700 10px -apple-system,Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap}
 .ui-layer-song{box-shadow:inset 0 0 0 1px rgba(96,165,250,.28)}
 .ui-layer-song .ui-layer-name{color:#bfdbfe;flex:1 1 60px} /* база > 0: при узкой панели имя не вытесняется шапкой, сжимается вместе с метой */
 .ui-layer-song .ui-layer-meta{flex:0 1 auto}
 .ui-layer-song .ui-layer-top{container-type:inline-size} /* ширина строки решает, показывать ли мету */
 @container (max-width:240px){.ui-layer-song .ui-layer-meta{display:none}} /* очень узко: имя важнее меты */
 /* Контекстное меню */
.ui-ctx{position:fixed;z-index:2000;min-width:190px;padding:var(--space-xs);background:var(--bg-panel);border:1px solid var(--line);border-radius:var(--radius-popover);box-shadow:0 10px 30px rgba(0,0,0,.5)}
.ui-ctx-item{display:flex;align-items:center;width:100%;height:var(--compact-control-height);padding:0 var(--space-lg);border:0;border-radius:var(--radius-md);background:transparent;color:var(--text);font:500 12px -apple-system,Arial,sans-serif;text-align:left;cursor:pointer;white-space:nowrap}
.ui-ctx-item:hover,.ui-ctx-item:focus-visible{background:var(--bg-hover);outline:none}
.ui-ctx-danger{color:var(--danger-text)}
.ui-ctx-sep{height:1px;margin:var(--space-xs) var(--space-sm);background:var(--line)}
/* Ручка ширины колонки */
.ui-resize-w{position:absolute;top:0;bottom:0;width:8px;cursor:col-resize;touch-action:none;z-index:3;outline:none}
.ui-resize-w-right{left:-4px}
.ui-resize-w-left{right:-4px}
.ui-resize-w::after{content:'';position:absolute;top:0;bottom:0;left:3px;width:2px;background:transparent;border-radius:1px;transition:background 120ms}
.ui-resize-w:hover::after,.ui-resize-w.ui-active::after,.ui-resize-w:focus-visible::after{background:var(--accent)}
/* Список лупов — плоский, без внешнего контейнера; «квадрат» — сама дорожка лупа (drawBar), между лупами линия */
.ui-layers{display:flex;flex-direction:column;gap:0;margin-top:var(--space-sm)}
.ui-layers-empty{color:var(--dim);font:500 11px -apple-system,Arial,sans-serif;line-height:1.5;padding:var(--space-sm) var(--space-2xs)}
/* Строка лупа — без карточки: плоская, разделитель между лупами линией */
.ui-layer{display:flex;flex-direction:column;align-items:stretch;gap:var(--space-2xs);padding:var(--space-md) var(--space-md) var(--space-md) var(--space-lg);border-radius:0;background:transparent;cursor:pointer;user-select:none;outline:none;border:0;border-bottom:1px solid var(--line);transition:background 120ms}
.ui-layer:hover{background:var(--bg-hover);border-radius:var(--radius-md)}
.ui-layer:last-child{border-bottom-color:transparent}
.ui-layer-top{width:100%}
.ui-layer:hover{background:var(--bg-hover)}
.ui-layer:focus-visible{outline:1px solid var(--accent);outline-offset:-1px}
.ui-layer-active{background:var(--bg-hover)}
.ui-layer-dot{width:var(--status-dot-size);height:var(--status-dot-size);border-radius:50%;background:var(--line-strong);flex:0 0 auto}
.ui-layer-active .ui-layer-dot{background:var(--accent);box-shadow:0 0 6px var(--accent)}
.ui-layer-main{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:var(--space-2xs)}
.ui-layer-name{font:600 12px -apple-system,Arial,sans-serif;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-layer-meta{font:500 10px ui-monospace,Menlo,monospace;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-layer-x{flex:0 0 auto;width:var(--track-button-size);height:var(--track-button-size);border:0;border-radius:var(--radius-md);background:transparent;color:var(--dim);font:500 16px/1 ui-monospace,Menlo,monospace;cursor:pointer;opacity:0;transition:opacity 120ms,background 120ms}
.ui-layer:hover .ui-layer-x,.ui-layer-x:focus-visible{opacity:1}
.ui-layer-x:hover{background:var(--bg-panel);color:var(--text)}
@media (max-width:900px){.ui-col-left{display:none}}
/* Плейсхолдеры */
.ui-sel-search::placeholder,.ui-scrubber input::placeholder{color:var(--dim);opacity:1}
/* Вертушки (detent dial) */
/* Вертикальные фейдеры (зеркало контроллера) */
.ui-faders{display:flex;gap:3px;height:150px;margin:var(--space-sm) 0 var(--space-xs)}
.ui-fader-col{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:stretch;gap:3px}
.ui-fl-num{font:600 9px ui-monospace,Menlo,monospace;color:var(--dim);text-align:center}
.ui-fader{flex:1 1 0;position:relative;background:var(--bg-control);border-radius:var(--radius-md);cursor:pointer;user-select:none;touch-action:none;outline:none;overflow:hidden;transition:background 150ms}
.ui-fader:hover,.ui-fader.ui-active{background:var(--bg-hover)}
.ui-fader:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ui-fl-fill{position:absolute;left:0;right:0;bottom:0;background:var(--fill);border-radius:0 0 var(--radius-md) var(--radius-md)}
.ui-fl-thumb{position:absolute;left:4px;right:4px;height:10px;margin-bottom:-5px;border-radius:var(--radius-xs);background:var(--thumb);box-shadow:0 1px 4px rgba(0,0,0,.6);pointer-events:none}
.ui-fl-zero{position:absolute;left:4px;right:4px;top:50%;height:1px;background:var(--tick);pointer-events:none}
.ui-fl-name{font:600 7px -apple-system,Arial,sans-serif;letter-spacing:0;text-transform:uppercase;color:var(--muted);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-fl-val{font:500 10px ui-monospace,Menlo,monospace;text-align:center;color:var(--text);font-variant-numeric:tabular-nums}
.ui-dials{display:grid;grid-template-columns:repeat(4,1fr);gap:var(--space-2xs) 0;justify-items:center;margin:var(--space-sm) 0 var(--space-2xs)}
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
.ui-dial-ind i{position:absolute;top:3px;left:50%;width:3px;height:9px;margin-left:-1.5px;border-radius:var(--radius-xs);background:var(--text)}
.ui-dial-name{font:600 8px -apple-system,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);white-space:nowrap;max-width:90%;overflow:hidden;text-overflow:ellipsis}
.ui-dial-val{font:500 11px ui-monospace,Menlo,monospace;color:var(--text);font-variant-numeric:tabular-nums;line-height:1.2}
.ui-dial-min,.ui-dial-max{display:none;position:absolute;font:500 9px ui-monospace,Menlo,monospace;color:var(--dim);transform:translate(-50%,-50%);pointer-events:none;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.ui-scrubber .ui-fill,.ui-scrubber .ui-thumb,.ui-scrubber .ui-thumb i,.ui-btn{transition:none}}
`;
let cssInjected = false;
export function injectCss(): void {
    if (cssInjected) return;
    cssInjected = true;
    document.head.append(h('style', { text: css }));
}

// ---------- Scrubber ----------
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
const roundToStep = (v: number, step: number, min: number): number => Math.round((v - min) / step) * step + min;
const reduceMotion = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export type ScrubberOpts = {
    label?: string; min?: number; max?: number; step?: number; ticks?: number; decimals?: number;
    value?: number; format?: (v: number) => string; onChange?: (v: number) => void;
    /** Скрытый трек (класс ui-collapsed): клик сначала разворачивает, значение не меняет. */
    onExpand?: () => void;
};
export type ScrubberApi = { el: HTMLElement; get: () => number; set: (v: number) => void; onChange: (fn: (v: number) => void) => void };

export function Scrubber(opts: ScrubberOpts): ScrubberApi {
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
    const trackW = (): number => Math.max(1, root.clientWidth - VAL_W);
    const pct = (): number => ((value - min) / (max - min)) * 100;
    const render = (): void => {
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

    const listeners = new Set<(v: number) => void>();
    const setValue = (v: number, fire = true): void => {
        const next = clamp(roundToStep(v, step, min), min, max);
        if (next === value) return;
        value = next;
        render();
        if (fire) listeners.forEach(fn => fn(value));
    };

    const fromPointer = (clientX: number): number => {
        const r = root.getBoundingClientRect();
        return min + clamp((clientX - r.left) / trackW(), 0, 1) * (max - min);
    };
    let dragging = false;
    root.addEventListener('pointerdown', (e) => {
        if (e.target instanceof Element && e.target.tagName === 'INPUT') return;
        if (root.classList.contains('ui-collapsed')) { root.classList.remove('ui-collapsed'); opts.onExpand?.(); e.preventDefault(); return; }
        if (reduceMotion()) root.classList.add('ui-drag');
        dragging = true;
        root.setPointerCapture(e.pointerId);
        root.classList.add('ui-active');
        setValue(fromPointer(e.clientX));
        e.preventDefault();
    });
    root.addEventListener('pointermove', (e) => { if (dragging) setValue(fromPointer(e.clientX)); });
    const end = (): void => { dragging = false; root.classList.remove('ui-active', 'ui-drag'); };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
    root.addEventListener('pointerenter', () => root.classList.add('ui-active'));
    root.addEventListener('pointerleave', () => { if (!dragging) root.classList.remove('ui-active'); });

    // Клавиатура: стрелки, Home/End; Enter — ввод числа
    root.addEventListener('keydown', (e) => {
        let next: number;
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
    function beginEdit(): void {
        const input = h('input', { type: 'number', min, max, step, value: value.toFixed(decimals) }) as HTMLInputElement;
        root.append(input);
        input.focus(); input.select();
        let closed = false;
        const done = (apply: boolean): void => {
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
    return { el: root, get: () => value, set: (v) => setValue(v, false), onChange: (fn) => { listeners.add(fn); } };
}

// ---------- Button / Toggle ----------
export type ButtonApi = { el: HTMLButtonElement; setLabel: (l: string) => void; show: (v?: boolean) => void; onClick: (fn: () => void) => void };

export function Button(label: string, onClick: (e: MouseEvent) => void): ButtonApi {
    const dot = h('span', { class: 'ui-dot', style: 'display:none' });
    const text = h('span', { text: label });
    const root = h('button', { class: 'ui-btn', type: 'button', onclick: onClick }, dot, text) as HTMLButtonElement;
    return {
        el: root,
        setLabel: (l) => { text.textContent = l; },
        show: (v = true) => { root.style.display = v ? '' : 'none'; },
        onClick: (fn) => root.addEventListener('click', fn),
    };
}

// Переключатель: кнопка с точкой-индикатором (вкл — зелёная)
export function Toggle(label: string, checked: boolean, onChange?: (v: boolean) => void): { el: HTMLElement; get: () => boolean; set: (v: boolean) => void } {
    const dot = h('span', { class: 'ui-dot' });
    const text = h('span', { text: label });
    const root = h('button', { class: 'ui-btn', type: 'button', role: 'switch' }, dot, text);
    let value = !!checked;
    const render = (): void => { root.classList.toggle('ui-on', value); root.setAttribute('aria-checked', String(value)); };
    render();
    root.addEventListener('click', () => { value = !value; render(); onChange?.(value); });
    return { el: root, get: () => value, set: (v) => { value = !!v; render(); } };
}

// ---------- Select: свой дропдаун с поиском (нативный <select> не используется) ----------
type SelectOption = { value: string; label: string };

export type SelectOpts = { inline?: boolean };
export function Select(label: string, options: (string | SelectOption)[], value: string | null, onChange?: (v: string) => void, mode: SelectOpts = {}) {
    let opts: SelectOption[] = [], current: string = value ?? '', open = false, hl = -1;
    const textEl = h('span', { class: 'ui-sel-text' });
    const btn = h('button', { class: 'ui-btn ui-select-btn', type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label },
        textEl, h('span', { class: 'ui-sel-chev', text: '▾' }));
    const search = h('input', { class: 'ui-sel-search', type: 'text', placeholder: 'Поиск…', 'aria-label': 'Поиск: ' + label }) as HTMLInputElement;
    const list = h('div', { class: 'ui-sel-list', role: 'listbox' });
    // Поповер живёт в body, чтобы не обрезался прокруткой панели
    const pop = h('div', { class: 'ui-sel-pop' }, search, list);
    // Инлайн-режим: поиск и список всегда развёрнуты внутри панели (без кнопки и поповера в body)
    const root = mode.inline ? h('div', { class: 'ui-select ui-select-inline ui-row' }, search, list) : h('div', { class: 'ui-select ui-row' }, btn);

    const currentLabel = (): string => opts.find(o => o.value === current)?.label ?? '';
    const renderValue = (): void => { textEl.textContent = currentLabel(); btn.title = currentLabel(); };
    const matches = (): SelectOption[] => {
        const q = search.value.trim().toLowerCase();
        return q ? opts.filter(o => o.label.toLowerCase().includes(q) || String(o.value).toLowerCase().includes(q)) : opts;
    };
    // Подсветка при наведении не должна пересобирать список: replaceChildren уничтожает вариант
    // до того, как сработает click, и выбор «не применяется»
    const setHl = (i: number): void => {
        if (i === hl) return;
        list.querySelector('.ui-hl')?.classList.remove('ui-hl');
        hl = i;
        list.children[i]?.classList.add('ui-hl');
        list.querySelector('.ui-hl')?.scrollIntoView({ block: 'nearest' });
    };
    const renderList = (): void => {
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
    const setOptions = (listIn: (string | SelectOption)[]): void => {
        opts = listIn.map(o => (typeof o === 'object' ? o : { value: o, label: String(o) }));
        if (!opts.some(o => o.value === current)) current = opts[0]?.value ?? '';
        renderValue();
        if (open || mode.inline) renderList();
    };
    const position = (): void => {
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
    const openPop = (): void => {
        if (open) return;
        open = true; root.classList.add('ui-open'); btn.setAttribute('aria-expanded', 'true');
        search.value = ''; search.hidden = false; // поиск показываем всегда, даже если вариант один
        hl = Math.max(0, opts.findIndex(o => o.value === current));
        document.body.append(pop);
        position(); renderList();
        if (!search.hidden) search.focus();
        window.addEventListener('resize', position);
        window.addEventListener('scroll', position, true);
        document.addEventListener('pointerdown', outside, true);
    };
    const closePop = (focusBack = false): void => {
        if (!open) return;
        open = false; root.classList.remove('ui-open'); btn.setAttribute('aria-expanded', 'false');
        pop.remove();
        window.removeEventListener('resize', position);
        window.removeEventListener('scroll', position, true);
        document.removeEventListener('pointerdown', outside, true);
        if (focusBack) btn.focus();
    };
    const outside = (e: PointerEvent): void => { if (!pop.contains(e.target as Node) && !btn.contains(e.target as Node)) closePop(); };
    const choose = (v: string): void => {
        if (mode.inline) {
            const changed = v !== current;
            current = v; renderValue(); renderList();
            if (changed) onChange?.(v);
            return;
        }
        closePop(true);
        if (v === current) return;
        current = v; renderValue(); onChange?.(v);
    };

    if (mode.inline) {
        search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { search.value = ''; renderList(); } });
        setOptions(options);
        return { el: root, get: () => current, set: (v: string) => { current = v; renderValue(); renderList(); }, setOptions };
    }
    btn.addEventListener('click', () => (open ? closePop(true) : openPop()));
    const listKeys = (e: KeyboardEvent): void => {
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
        set: (v: string) => { current = v; renderValue(); }, // программно: без вызова onChange
        setOptions,
        open: openPop,
    };
}

// ---------- Поле «только чтение» (значение обновляется извне) ----------
export function ReadOnly<T>(label: string, getValue: () => T, format?: (v: T) => string): { el: HTMLElement; set: (v: T) => void } {
    const valEl = h('span', { class: 'ui-val' });
    const root = h('div', { class: 'ui-readonly ui-row' }, h('span', { text: label }), valEl);
    const set = (v: T): void => { valEl.textContent = format ? format(v) : String(v); };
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
type StackOpts = { side?: 'left' | 'right'; minWidth?: number; maxWidth?: number };
type PanelLike = { el: HTMLElement };

export function Stack(...panels: (StackOpts | PanelLike)[]): HTMLElement {
    const first: StackOpts | PanelLike | undefined = panels[0];
    const opts: StackOpts = first && !('el' in first) ? (panels.shift() as StackOpts) : {};
    const side = opts.side === 'left' ? 'left' : 'right';
    const ps = panels as PanelLike[];
    const n = ps.length;
    const col = h('div', { class: 'ui-col ui-col-' + side });
    const MIN = 70;
    // По умолчанию — поровну между всеми панелями (последняя занимает остаток)
    const defaults = ps.map(() => 1 / n);
    const clampH = (hgt: number): number => Math.max(MIN, Math.min(hgt, col.clientHeight - MIN * (n - 1) - PANEL_SPLITTER_SIZE * (n - 1)));
    const heights: (number | null)[] = [];
    const appliers: ((hgt?: number, save?: boolean) => void)[] = [];
    const makeResizer = (above: PanelLike, i: number): HTMLElement => {
        // Новый ключ: старые (считанные до раскладки) значения игнорируются
        const key = 'ui-split2:' + side + ':' + i;
        const resizer = h('div', { class: 'ui-resize', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Разделитель панелей', title: 'Тянуть, чтобы изменить высоту' });
        const apply = (hgt?: number, save = false): void => {
            // hgt undefined → пересчитать от текущей/сохранённой высоты (после раскладки или ресайза окна)
            const raw = hgt ?? heights[i] ?? (col.clientHeight * defaults[i]);
            const v = clampH(raw);
            heights[i] = v;
            above.el.style.flex = '0 0 ' + v + 'px';
            if (save) writeRawSetting(key, String(v));
        };
        const saved = Number(readRawSetting(key));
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
        resizer.addEventListener('dblclick', () => { try { localStorage.removeItem(key); } catch { /* приватный режим */ } heights[i] = null; apply(); });
        window.addEventListener('resize', () => apply());
        return resizer;
    };
    ps.forEach((p, i) => {
        // Последняя панель всегда занимает остаток колонки (ui-bottom): при единственной панели
        // класс ui-top (flex:0 0 auto) схлопывает тело (flex-basis:0, min-height:0) в ноль
        p.el.classList.add(i === n - 1 ? 'ui-bottom' : i === 0 ? 'ui-top' : 'ui-mid');
        col.append(p.el);
        if (i < n - 1) col.append(makeResizer(p, i));
    });

    // ---- Ширина колонки ----
    const MINW = opts.minWidth ?? 180, MAXW = opts.maxWidth ?? 520;
    const DEF_W = side === 'left' ? 220 : DEFAULT_PANEL_WIDTH;
    const wKey = 'ui-side-w:' + side;
    const handle = h('div', { class: 'ui-resize-w ui-resize-w-' + side, role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Ширина панели', title: 'Тянуть, чтобы изменить ширину' });
    const savedW = Number(readRawSetting(wKey));
    const applyW = (w?: number, save = false): void => {
        const v = Math.max(MINW, Math.min(Math.round(w ?? savedW ?? 0) || DEF_W, MAXW));
        col.style.width = v + 'px';
        if (save) writeRawSetting(wKey, String(v));
        // рулон и высоты секций пересчитываются по фактической ширине колонок
        window.dispatchEvent(new Event('resize'));
    };
    // Левая колонка: ручка на правой кромке — мышь вправо = шире; правая: ручка на левой кромке — мышь влево = шире
    const delta = (x: number): number => (side === 'left' ? x - startX : startX - x);
    let startX = 0, startW = 0;
    handle.addEventListener('pointerdown', (e) => {
        e.preventDefault(); handle.setPointerCapture(e.pointerId); handle.classList.add('ui-active');
        startX = e.clientX; startW = col.getBoundingClientRect().width;
    });
    handle.addEventListener('pointermove', (e) => {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        applyW(startW + delta(e.clientX));
    });
    const endW = (e: PointerEvent): void => {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        handle.releasePointerCapture(e.pointerId); handle.classList.remove('ui-active');
        applyW(startW + delta(e.clientX), true);
    };
    handle.addEventListener('pointerup', endW); handle.addEventListener('pointercancel', endW);
    handle.addEventListener('dblclick', () => { try { localStorage.removeItem(wKey); } catch { /* приватный режим */ } applyW(DEF_W, true); });
    handle.addEventListener('keydown', (e) => {
        const d = ({ ArrowLeft: -20, ArrowRight: 20 } as Record<string, number>)[e.key];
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
export type PanelApi = {
    el: HTMLElement;
    readonly header: HTMLElement;
    readonly body: HTMLElement;
    group: (name: string, open?: boolean) => HTMLElement;
    add: <T extends Node>(node: T) => T;
    scrubber: (opts: ScrubberOpts) => ScrubberApi;
    button: (label: string, onClick: (e: MouseEvent) => void) => ButtonApi;
    toggle: (label: string, checked: boolean, onChange?: (v: boolean) => void) => ReturnType<typeof Toggle>;
    select: (label: string, options: (string | SelectOption)[], value: string | null, onChange?: (v: string) => void) => ReturnType<typeof Select>;
    readonly: <T>(label: string, getValue: () => T, format?: (v: T) => string) => ReturnType<typeof ReadOnly<T>>;
    dial: (item: DialOpts) => ReturnType<typeof Dial>;
    dials: (items: DialOpts[], opts?: { size?: number; cols?: number }) => ReturnType<typeof Dials>;
    faders: (items: FaderItem[], opts?: { format?: (v: number) => string; height?: number }) => ReturnType<typeof Faders>;
};

export function Panel(title = 'Controls', className = ''): PanelApi {
    injectCss();
    const header = h('div', { class: 'ui-panel-head' }, h('span', { text: title }));
    const body = h('div', { class: 'ui-panel-body' });
    let container: HTMLElement = body; // текущая секция: контролы добавляются в последнюю созданную группу
    const root = h('div', { class: 'ui-panel' + (className ? ' ' + className : '') }, header, body);
    document.body.append(root);

    const panel: PanelApi = {
        el: root,
        header,
        body,
        // Группа: заголовок-кнопка сворачивает/разворачивает свои пункты; состояние запоминается
        group(name, open = true) {
            const gKey = 'ui-group:' + name;
            const saved = readRawSetting(gKey);
            const isOpen = saved === null ? open : saved === '1';
            const content = h('div', { class: 'ui-group-body' });
            const chev = h('span', { class: 'ui-chev', text: '▾' });
            const head = h('button', { class: 'ui-group-head', type: 'button', 'aria-expanded': String(isOpen) }, chev, h('span', { text: name }));
            const section = h('div', { class: 'ui-group' + (isOpen ? '' : ' ui-closed') }, head, content);
            head.addEventListener('click', () => {
                const closed = section.classList.toggle('ui-closed');
                head.setAttribute('aria-expanded', String(!closed));
                writeRawSetting(gKey, closed ? '0' : '1');
            });
            body.append(section);
            container = content;
            return section;
        },
        add: (node) => { container.append(node); return node; },
        scrubber(opts) { const c = Scrubber(opts); container.append(c.el); return c; },
        button(label, onClick) { const b = Button(label, onClick); container.append(b.el); return b; },
        toggle(label, checked, onChange) { const t = Toggle(label, checked, onChange); container.append(t.el); return t; },
        select(label, options, value, onChange) { const s = Select(label, options, value, onChange); container.append(s.el); return s; },
        readonly(label, getValue, format) { const r = ReadOnly(label, getValue, format); container.append(r.el); return r; },
        dial(item) { const d = Dial(item); container.append(d.el); return d; },
        dials(items, opts = {}) { const g = Dials(items, opts); container.append(g.el); return g; },
        faders(items, opts = {}) { const f = Faders(items, opts); container.append(f.el); return f; },
    };
    return panel;
}

// ---------- Dial: вертушка с защёлками (порт Detent Dial, Kokonut UI, MIT) ----------
// Обход 270° (от 7:30 до 4:30), притяжение к ближайшей зарубке, пружинная доводка,
// инерция при «броске», клавиатура, двойной клик — сброс к defaultValue.
const DIAL_SWEEP = 270, DIAL_START = -135, DIAL_OVERSHOOT = 16, DIAL_DETENT = 0.65;
const DIAL_MAX_TICKS = 9, DIAL_WAVE_H = 0, DIAL_WAVE_W = 12, DIAL_DEAD = 12;
const DIAL_FLICK = 0.4, DIAL_WINDOW = 80, DIAL_COAST = 0.3;
const dialDamp = (d: number, max: number): number => max * (1 - Math.exp(-d / max));
const dialClamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const dialSnap = (v: number, min: number, step: number): number => Number((Math.round((v - min) / step) * step + min).toFixed(10));
const dialPolar = (cx: number, r: number, a: number): { x: number; y: number } => ({ x: cx + r * Math.sin(a * Math.PI / 180), y: cx - r * Math.cos(a * Math.PI / 180) });
const dialAngle = (e: PointerEvent, r: DOMRect): { a: number; d: number } => ({ a: Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2))) * 180 / Math.PI,
    d: Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) });

export type DialOpts = { label?: string; min?: number; max?: number; step?: number; value?: number; defaultValue?: number; onChange?: (v: number) => void; format?: (v: number) => string; size?: number };
type Anim = { x: number; v: number; target: number; dt: number; t: number };

export function Dial({ label = '', min = -24, max = 24, step = 1, value: valueProp = 0, defaultValue, onChange, format = (v: number) => v + " dB", size = 64 }: DialOpts) {
    const range = max - min;
    const def = dialClamp(defaultValue ?? valueProp, min, max);
    let value = dialClamp(valueProp, min, max), raw = value, committed = value;
    const c = size / 2, outer = c - 3, knobSize = Math.round(size * 0.62);
    const tickCount = Math.max(1, Math.min(Math.round(range / step), DIAL_MAX_TICKS));
    const ticks: SVGLineElement[] = [];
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
    const rotationOf = (r: number): number => r < min ? DIAL_START - dialDamp((min - r) * degPer, DIAL_OVERSHOOT)
        : r > max ? DIAL_START + DIAL_SWEEP + dialDamp((r - max) * degPer, DIAL_OVERSHOOT)
        : DIAL_START + ((dialSnap(r, min, step) + (r - dialSnap(r, min, step)) * (1 - DIAL_DETENT)) - min) * degPer;
    const tickLen = (i: number, angle: number): number => {
        const a = DIAL_START + (i / tickCount) * DIAL_SWEEP;
        const anchor = i === 0 || i === tickCount || i * 2 === tickCount, major = i % 5 === 0;
        const base = anchor ? 11 : major ? 8 : 5;
        const d = (a - angle) / DIAL_WAVE_W;
        return Math.round((base + DIAL_WAVE_H * Math.exp(-d * d)) * 10) / 10;
    };
    const lit = Math.round(((value - min) / (range || 1)) * tickCount);
    const render = (angle: number): void => {
        ind.style.transform = `rotate(${angle}deg)`;
        for (let i = 0; i <= tickCount; i++) {
            const len = tickLen(i, angle), l = ticks[i];
            const a = dialPolar(c, outer - len, DIAL_START + (i / tickCount) * DIAL_SWEEP), b = dialPolar(c, outer, DIAL_START + (i / tickCount) * DIAL_SWEEP);
            l.setAttribute('x1', String(a.x)); l.setAttribute('y1', String(a.y)); l.setAttribute('x2', String(b.x)); l.setAttribute('y2', String(b.y));
            l.setAttribute('stroke-width', i === lit ? '2' : '1.5');
            l.classList.toggle('ui-cur', i === lit); l.classList.toggle('ui-lit', i <= lit);
        }
        valEl.textContent = format(value);
        knob.setAttribute('aria-valuenow', String(value)); knob.setAttribute('aria-valuetext', format(value));
    };
    const commit = (r: number): void => {
        const next = dialClamp(dialSnap(r, min, step), min, max);
        if (next === committed) return;
        committed = next; value = next; onChange?.(value);
    };
    let raf = 0, anim: Anim | null = null;
    const frame = (): void => {
        raf = 0;
        if (anim) { anim.t += anim.dt; const { x, v } = anim; const k = 140, dmp = 24, dt = anim.dt; const a = -k * (x - anim.target) - dmp * v; anim.v = v + a * dt; anim.x = x + anim.v * dt; raw = anim.x;
            if (Math.abs(anim.x - anim.target) < 0.005 && Math.abs(anim.v) < 0.01) { raw = anim.target; anim = null; } }
        commit(raw); render(rotationOf(raw));
        if (anim) raf = requestAnimationFrame(frame);
    };
    const kick = (): void => { if (!raf) raf = requestAnimationFrame(frame); };
    const settleTo = (target: number, velocity = 0): void => { anim = { x: raw, v: velocity, target, dt: 1 / 60, t: 0 }; kick(); };
    const setValue = (v: number, fire = true): void => {
        anim = null; const next = dialClamp(dialSnap(v, min, step), min, max); raw = next; committed = next; value = next;
        if (fire) onChange?.(value); kick();
    };
    const stepBy = (delta: number): void => setValue(committed + delta);

    type Drag = { id: number; rect: DOMRect; lastAngle: number; samples: { t: number; v: number }[] };
    let drag: Drag | null = null;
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
    const up = (e: PointerEvent): void => {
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
        const steps: Record<string, number> = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big, Home: min - committed, End: max - committed, Enter: def - committed };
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
    return { el: root, get: () => value, set: (v: number) => setValue(v, false) };
}

// Сетка вертушек; set(i, v) — синхронизация с внешним контроллером без onChange
export function Dials(items: DialOpts[], opts: { size?: number; cols?: number } = {}) {
    const dials = items.map((it) => Dial({ ...it, size: opts.size ?? 64 }));
    const root = h('div', { class: 'ui-dials', style: opts.cols ? `grid-template-columns:repeat(${opts.cols},1fr)` : '' }, ...dials.map(d => d.el));
    return { el: root, set: (i: number, v: number) => dials[i]?.set(v), get: (i: number) => dials[i]?.get() };
}

// ---------- Faders: банк вертикальных фейдеров (зеркало контроллера) ----------
// items: [{ label, value, onChange }]; шкала −24…+24 dB, 0 dB — риска по центру.
export type FaderItem = { label: string; value: number; onChange?: (v: number) => void };

export function Faders(items: FaderItem[], opts: { format?: (v: number) => string; height?: number } = {}) {
    const min = -24, max = 24;
    const format = opts.format ?? ((v: number) => (v > 0 ? '+' : '') + v + ' dB');
    const tracks: { setValue: (v: number, fire?: boolean) => void }[] = [];
    const cols = items.map((it, i) => {
        const fill = h('div', { class: 'ui-fl-fill' }), thumb = h('div', { class: 'ui-fl-thumb' });
        const track = h('div', { class: 'ui-fader', tabIndex: 0, role: 'slider', 'aria-label': it.label,
            'aria-valuemin': min, 'aria-valuemax': max }, fill, h('i', { class: 'ui-fl-zero' }), thumb);
        const valEl = h('span', { class: 'ui-fl-val' });
        const col = h('div', { class: 'ui-fader-col' }, h('span', { class: 'ui-fl-num', text: String(i + 1) }), track,
            h('span', { class: 'ui-fl-name', text: it.label }), valEl);
        let value = it.value;
        const render = (): void => {
            const p = ((value - min) / (max - min)) * 100;
            fill.style.height = p + '%'; thumb.style.bottom = p + '%';
            valEl.textContent = format(value); track.setAttribute('aria-valuenow', String(value));
        };
        const setValue = (v: number, fire = true): void => {
            const next = Math.min(max, Math.max(min, Math.round(v)));
            if (next === value) return;
            value = next; render();
            if (fire) it.onChange?.(value);
        };
        const fromPointer = (y: number): number => { const r = track.getBoundingClientRect(); return min + (1 - Math.min(1, Math.max(0, (y - r.top) / r.height))) * (max - min); };
        let dragging = false;
        track.addEventListener('pointerdown', (e) => { dragging = true; track.setPointerCapture(e.pointerId); track.classList.add('ui-active'); setValue(fromPointer(e.clientY)); e.preventDefault(); });
        track.addEventListener('pointermove', (e) => { if (dragging) setValue(fromPointer(e.clientY)); });
        const end = (): void => { dragging = false; track.classList.remove('ui-active'); };
        track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
        track.addEventListener('dblclick', () => setValue(0));
        track.addEventListener('keydown', (e) => {
            const steps: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 6, PageDown: -6, Home: min - value, End: max - value, Enter: -value };
            if (!(e.key in steps)) return;
            e.preventDefault(); e.stopPropagation(); setValue(value + steps[e.key]);
        });
        render(); tracks.push({ setValue });
        return col;
    });
    return { el: h('div', { class: 'ui-faders', style: opts.height ? `height:${opts.height}px` : '' }, ...cols),
        set: (i: number, v: number) => tracks[i]?.setValue(v, false), get: (_i: number): undefined => undefined };
}
