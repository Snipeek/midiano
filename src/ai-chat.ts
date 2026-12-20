// ИИ-чат для слоя: двойной клик по строке в «Дорожках» заменяет список слоёв режимом чата.
// Модель описывает барабанный луп блоком ```loop { bpm, bars, hits:[{pad, beat, velocity}] }```
// и он сразу применяется к слою. Ключ API хранится только на dev-сервере (server/ai-plugin.js).
import { PADS } from './drums';
import { BPM_MIN, BPM_MAX } from './domain/tempo';
import type { LoopSpec } from './domain/hit';

const API = (import.meta.env.BASE_URL || '/') + 'api/ai';
const MAX_TOKENS = 4096;
const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';

const SYSTEM = `Ты — драм-машина в приложении Midiano. Пользователь называет трек, жанр или настроение — ты отвечаешь барабанным лупом.
Если пользователь спрашивает о текущем лупе (как называется ритм, что в нём, как его описать) — отвечай коротко текстом, БЕЗ блока loop. Блок loop возвращай только когда просят сделать или заменить ритм. В каждом блоке loop указывай поле "name" — короткое название стиля лупа (2–4 слова, например "техно 128", "рок-н-ролл", "фанк 100"): оно станет именем слоя.
Инструменты (pad): ${PADS.map((p, i) => `${i}=${p.label}`).join(', ')}.
Формат лупа — блок кода с тегом loop, строго валидный JSON, без комментариев:
\`\`\`loop
{"bpm": 110, "bars": 2, "hits": [{"pad": 0, "beat": 0, "velocity": 0.9}]}
\`\`\`
Правила:
- beat — позиция в четвертях от начала лупа (0 = первая доля), от 0 до bars*4; subdivisions 0.25/0.5 допустимы.
- bars — целое от 1 до 4. bpm — реалистичный темп трека.
- делай музыкальный, играбельный бит: kick/snare — каркас, hat — ритм, остальные — для вкуса. 8–40 ударов на 2 такта.
- если просят изменить бит (быстрее, проще, без хата и т.п.) — верни полный новый луп, а не разницу.
- если в конце системного текста есть «Текущий луп слоя» — это единственный актуальный луп (старые блоки loop в диалоге устарели). При правке начинай с его JSON: сохраняй все удары, которые не затрагивает просьба, с теми же beat и velocity; меняй/добавляй только то, что просят.
- если просят продолжить или разнообразить — увеличь bars (не больше 4), оставь исходные такты на своих местах и допиши новые в том же характере, с развитием (вариация последней доли, сбивка, другой инструмент).
- если вопрос не про луп — отвечай текстом без блока loop.
Отвечай по-русски, одним коротким предложением до блока.`;

const css = `
.ai-view{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;font:500 13px -apple-system,Arial,sans-serif}
/* Тело панели задаёт всем детям flex:0 0 auto — переписываем, чтобы диалог занял всё свободное место */
.ui-panel-body > .ai-view{flex:1 1 auto;min-height:0}
.ai-view[hidden]{display:none}
/* Шестерёнка настроек лупа в шапке «Дорожек» и её поповер */
.ui-gear{flex:0 0 auto;width:26px;height:26px;margin-left:auto;border:0;border-radius:7px;background:transparent;color:var(--muted);font-size:15px;line-height:1;cursor:pointer;transition:background 150ms,color 150ms}
.ui-gear:hover,.ui-gear-on{background:var(--bg-hover);color:var(--text)}
/* Настройки лупа — «остров» под шапкой «Дорожек»: клик по ⚙ плавно раскрывает их как продолжение шапки */
.ui-island-wrap{display:grid;grid-template-rows:0fr;transition:grid-template-rows 260ms cubic-bezier(.2,.8,.2,1);min-height:0;
  border-bottom:0 solid var(--line);transition:grid-template-rows 260ms cubic-bezier(.2,.8,.2,1),border-bottom-width 260ms}
.ui-panel.island-open .ui-island-wrap{grid-template-rows:1fr;border-bottom-width:1px}
.ui-island{overflow:hidden;min-height:0;opacity:0;transform:translateY(-6px);transition:opacity 200ms,transform 260ms cubic-bezier(.2,.8,.2,1);
  font:13px/1.3 -apple-system,Arial,sans-serif;letter-spacing:normal;text-transform:none;color:var(--text)}
.ui-panel.island-open .ui-island{opacity:1;transform:none;padding:8px 12px 12px}
/* В режиме чата прячем только кнопки списка; сам список показывает обсуждаемый и активный слой */
.ui-chat-mode > .ui-layer-btns{display:none !important}
/* Шапка чата («← Назад» + название лупа) встраивается в голову панели «Дорожки»: в режиме чата
   она заменяет заголовок «Дорожки», ⚙ и «остров» настроек; в теле остаются строки лупов и диалог */
.ui-panel.ui-chat-mode .ui-panel-head > span,.ui-panel.ui-chat-mode .ui-gear,.ui-panel.ui-chat-mode .ui-island-wrap{display:none !important}
.ai-head{display:flex;flex-direction:row;align-items:center;gap:10px;flex:1 1 auto;min-width:0}
.ai-back{display:grid;place-items:center;flex:none;width:30px;height:30px;border:1px solid var(--line);border-radius:8px;
  background:transparent;color:var(--muted);cursor:pointer;font:500 17px/1 system-ui,sans-serif}
.ai-back:hover{background:var(--bg-hover);color:var(--text)}
.ai-head-text{display:grid;gap:2px;min-width:0;flex:1}
.ai-head-title{font:650 13px/1.25 system-ui,sans-serif;letter-spacing:normal;text-transform:none;color:var(--text);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ai-head-label{color:var(--muted);font:500 10px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.04em;text-transform:none}

.ai-log{flex:1 1 auto;min-height:76px;overflow:auto;display:flex;flex-direction:column;gap:12px;
  padding:14px 3px 12px;scrollbar-width:thin;overscroll-behavior:contain}
.ai-log::before{content:'';flex:1 0 0;margin-bottom:-12px}
.ai-msg{flex:none;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;font:400 13px/1.55 system-ui,sans-serif}
.ai-user{align-self:flex-end;max-width:88%;padding:8px 11px;border:1px solid color-mix(in srgb,var(--accent) 28%,var(--line));
  border-radius:13px 13px 4px 13px;background:color-mix(in srgb,var(--accent) 16%,var(--bg-control));color:var(--text)}
.ai-bot{align-self:stretch;position:relative;padding:3px 4px 3px 12px;color:var(--text)}
.ai-bot::before{content:'';position:absolute;top:5px;bottom:5px;left:1px;width:2px;border-radius:2px;
  background:color-mix(in srgb,var(--accent) 60%,var(--line))}
.ai-bot.ai-err{color:#ffaba2}
.ai-bot.ai-err::before{background:#dc756a}
.ai-applied{flex:none;display:grid;gap:6px;padding:9px 11px;border:1px solid var(--line);border-radius:10px;
  background:var(--bg-control);color:var(--text)}
.ai-applied-top{display:flex;align-items:center;gap:7px;font:600 12px/1.4 system-ui,sans-serif}
.ai-applied-ico{flex:none;color:#83d8a4;font-size:13px}
.ai-applied-tags{display:flex;flex-wrap:wrap;gap:4px 7px;color:var(--muted);font:500 10px/1.4 ui-monospace,Menlo,monospace}
.ai-applied-tag + .ai-applied-tag::before{content:'·';margin-right:7px}

.ai-input{display:flex;align-items:flex-end;gap:8px;flex:none;padding:6px 6px 6px 11px;border-radius:12px;
  border:1px solid var(--line-strong);background:var(--bg-control);transition:border-color 150ms}
.ai-input:focus-within{border-color:var(--accent)}
.ai-input textarea{flex:1;min-width:0;min-height:30px;max-height:120px;box-sizing:border-box;padding:5px 0;border:0;
  background:transparent;color:var(--text);font:400 13px/20px system-ui,sans-serif;outline:none;resize:none;overflow-y:auto}
.ai-input textarea::placeholder{color:var(--muted)}
.ai-send{flex:none;width:30px;height:30px;border:0;border-radius:8px;background:var(--accent);color:#10141c;cursor:pointer;
  display:grid;place-items:center}
.ai-send svg{width:16px;height:16px}
.ai-send:hover:not(:disabled){filter:brightness(1.14)}
.ai-send:disabled{background:var(--bg-hover);color:var(--muted);cursor:default}
.ai-send.ai-busy svg{display:none}
.ai-send.ai-busy::after{content:'';width:12px;height:12px;border:2px solid var(--line-strong);border-top-color:currentColor;
  border-radius:50%;animation:ai-spin .8s linear infinite}
@keyframes ai-spin{to{transform:rotate(1turn)}}
@media(prefers-reduced-motion:reduce){.ai-send.ai-busy::after{animation:none}}
.ai-back:focus-visible,.ai-send:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ai-hint{margin:6px 2px 0;color:var(--muted);font:400 10px/1.45 system-ui,sans-serif}

`;

type Msg = { role: 'user' | 'assistant'; content: string };

let log: HTMLElement;
let input: HTMLTextAreaElement;
let sendBtn: HTMLButtonElement;
let onApply: ((l: LoopSpec) => void) | null = null;
let busy = false;
let history: Msg[] = [];
let getLoop: (() => LoopSpec | null) | null = null; // текущий луп слоя — чтобы модель могла его обсуждать
// Текущий луп слоя — тем же блоком loop JSON, что модель должна вернуть: правит готовую структуру, а не восстанавливает её из прозы
const loopDesc = () => {
    const l = getLoop?.(); if (!l || !l.hits.length) return '';
    const hits = l.hits.map(h => ({ pad: h.pad, beat: +h.beat.toFixed(3), velocity: +h.velocity.toFixed(2) }));
    return `\n\nТекущий луп слоя (${l.bpm} BPM, ${l.bars} такт(а), ${l.hits.length} ударов; beat — в четвертях, 0 = начало):\n\`\`\`loop\n${JSON.stringify({ bpm: l.bpm, bars: l.bars, hits })}\n\`\`\``;
};
let storeKey: string | null = null; // «midiano-ai-chat:<id слоя>» — диалог запоминается для каждого слоя
// Высота поля — по содержимому, как в ChatGPT (до max-height из CSS)
const fit = () => { if (input) { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; } };

const loadHistory = (key: string): Msg[] => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return Array.isArray(v) ? v.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string') : []; } catch { return []; } };
const saveHistory = () => { if (!storeKey) return; try { localStorage.setItem(storeKey, JSON.stringify(history.slice(-20))); } catch { /* приватный режим */ } };
// Текст ответа без блока лупа — для показа в пузыре
const visible = (full: string) => full.replace(/```loop[\s\S]*?(?:```|$)/g, '').replace(/```[\s\S]*?(?:```|$)/g, '').trim();

// Достаём ```loop {...}``` из ответа; невалидный блок — null
function parseLoop(text: string): LoopSpec | null {
    const m = text.match(/```loop\s*([\s\S]*?)```/);
    if (!m) return null;
    try {
        const j: { bpm: number; bars: number; hits: { pad: number; beat: number; velocity: number }[]; name?: string } = JSON.parse(m[1]);
        const bpm = Number(j.bpm), bars = Number(j.bars);
        if (!(bpm >= BPM_MIN && bpm <= BPM_MAX) || !(Number.isInteger(bars) && bars >= 1 && bars <= 4) || !Array.isArray(j.hits)) return null;
        const hits = j.hits
            .map((h) => ({ pad: Math.round(Number(h.pad)), beat: Number(h.beat), velocity: Number(h.velocity) }))
            .filter((h) => Number.isInteger(h.pad) && h.pad >= 0 && h.pad < PADS.length && h.beat >= 0 && h.beat < bars * 4)
            .map((h) => ({ ...h, velocity: Math.min(1, Math.max(0.05, isNaN(h.velocity) ? 0.8 : h.velocity)) }));
        const name = typeof j.name === 'string' && j.name.trim() ? j.name.trim().slice(0, 40) : undefined;
        return hits.length ? { bpm, bars, hits, name } : null;
    } catch { return null; }
}

function msgEl(text: string, who: 'user' | 'bot', err = false): HTMLElement {
    const d = document.createElement('div');
    d.className = `ai-msg ai-${who}${err ? ' ai-err' : ''}`;
    d.textContent = text;
    return d;
}
function addMsg(text: string, who: 'user' | 'bot', err = false): HTMLElement {
    const d = msgEl(text, who, err);
    log.append(d); log.scrollTop = log.scrollHeight;
    return d;
}
// Пользователь у низа переписки — тогда во время стриминга держим его там; если листает выше — скролл не дёргаем
const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 32;

function setBusy(b: boolean) {
    busy = b; sendBtn.disabled = b; sendBtn.setAttribute('aria-label', b ? 'Ожидание ответа' : 'Отправить'); sendBtn.classList.toggle('ai-busy', b);
    input.disabled = b;
}

type ChatLayerId = number | string;
type AiChatEvents = {
    onBack: () => void;
    onOpen: (layerId: ChatLayerId) => void;
};

/** Чат как режим панели «Дорожки»: main встраивается в тело панели, head («← Назад» + название лупа) — в её шапку. */
export function createAiChat({ onBack, onOpen }: AiChatEvents) {
    if (!document.getElementById('ai-chat-css')) { const st = document.createElement('style'); st.id = 'ai-chat-css'; st.textContent = css; document.head.append(st); }
    // Голова («← Назад» + название лупа) и тело — отдельные узлы: голова лежит в шапке панели, тело — под строками лупов
    const head = document.createElement('div'); head.className = 'ai-view ai-head'; head.hidden = true;
    head.innerHTML = `<button class="ai-back" type="button" aria-label="К дорожкам" title="К дорожкам">←</button><div class="ai-head-text"><div class="ai-head-title"></div><div class="ai-head-label">ИИ-чат лупа</div></div>`;
    const root = document.createElement('div'); root.className = 'ai-view'; root.hidden = true;
    root.innerHTML = `
      <div class="ai-log" role="log" aria-label="Переписка"></div>
      <div class="ai-input"><textarea aria-label="Сообщение для ИИ" placeholder="Например, добавь синкопы на хэте…" rows="1"></textarea>
        <button class="ai-send" type="button" aria-label="Отправить">${ICON}</button></div>
      <div class="ai-hint">Enter — отправить · Shift+Enter — новая строка</div>`;
    log = root.querySelector('.ai-log')!;
    input = root.querySelector('textarea')!;
    sendBtn = root.querySelector('.ai-send')!;
    const title = head.querySelector('.ai-head-title') as HTMLElement;
    input.addEventListener('input', fit);
    head.querySelector('.ai-back')!.addEventListener('click', onBack);
    sendBtn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
    return {
        head, main: root,
        /** Показать чат для слоя. applyLoop вызывается с распарсенным лупом. */
        open(layerInfo: { id: ChatLayerId; name: string; loop?: () => LoopSpec | null }, applyLoop: (l: LoopSpec) => void) {
            onApply = applyLoop;
            getLoop = layerInfo.loop || null;
            title.textContent = layerInfo.name;
            head.hidden = false; root.hidden = false;
            log.replaceChildren();
            // Возвращаемся в слой — продолжаем прошлый диалог, а не начинаем с нуля
            storeKey = `midiano-ai-chat:${layerInfo.id}`;
            history = loadHistory(storeKey);
            // Вся история — одним фрагментом и одна прокрутка: по узлу за раз это дало бы десятки принудительных layout при открытии
            const frag = document.createDocumentFragment();
            for (const m of history) {
                if (m.role === 'user') frag.append(msgEl(m.content, 'user'));
                else { const t = visible(m.content); if (t) frag.append(msgEl(t, 'bot')); const sp = parseLoop(m.content); if (sp) addApplied(sp, frag); }
            }
            log.append(frag);
            onOpen(layerInfo.id);
            log.scrollTop = log.scrollHeight;
            input.focus();
        },
        // Название лупа в шапке — обновляется, когда ИИ переименовал слой после применения лупа
        setName(name: string) { title.textContent = name; },
        close() { head.hidden = true; root.hidden = true; },
    };
}

async function submit() {
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = ''; fit();
    addMsg(text, 'user');
    history.push({ role: 'user', content: text });
    const bot = addMsg('', 'bot');
    // Текст ответа — один живой узел: textContent на каждом чанке пересоздавал узел и заставлял браузер заново раскладывать пузырь
    const botText = document.createTextNode(''); bot.append(botText);
    setBusy(true);
    let full = '';
    // Обновление DOM — не чаще раза в кадр: SSE-дельты приходят пачками, и «запись → scrollHeight → запись» на каждой давал layout-thrashing
    let dirty = false, raf = 0;
    const paint = () => {
        raf = 0; if (!dirty) return; dirty = false;
        const stick = atBottom(); // читаем до записи, чтобы не было forced-layout после изменения
        botText.nodeValue = visible(full) || (full ? '…' : '');
        if (stick) log.scrollTop = log.scrollHeight;
    };
    try {
        const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ system: SYSTEM + loopDesc(), max_tokens: MAX_TOKENS, messages: history }) });
        if (!r.ok) throw new Error(await r.text());
        // SSE Anthropic: текст приходит в content_block_delta → text_delta
        const reader = r.body!.getReader(); const dec = new TextDecoder(); let buf = '';
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const parts = buf.split('\n\n'); buf = parts.pop() || '';
            for (const p of parts) {
                for (const line of p.split('\n')) {
                    if (!line.startsWith('data:')) continue;
                    try { const ev = JSON.parse(line.slice(5)); if (ev.type === 'content_block_delta' && ev.delta?.text) { full += ev.delta.text; dirty = true; } } catch { /* не JSON — пропускаем */ }
                }
            }
            if (dirty && !raf) raf = requestAnimationFrame(paint);
        }
        cancelAnimationFrame(raf); raf = 0; paint();
    } catch (e) {
        cancelAnimationFrame(raf); raf = 0;
        bot.classList.add('ai-err'); bot.textContent = `Ошибка: ${(e as Error).message}`;
        history.pop(); // неудавшийся запрос не мешает повторить
        setBusy(false); return;
    }
    // Блок loop не показываем в чате — он уже применён
    if (visible(full)) bot.textContent = visible(full); else bot.remove(); // ответ только лупом — пустой пузырь не нужен
    history.push({ role: 'assistant', content: full });
    // В памяти держим те же 20, что уходят в localStorage: иначе в долгой сессии контекст в запросе растёт без лимита
    history = history.slice(-20);
    saveHistory();
    const spec = parseLoop(full);
    // Модель не всегда присылает name — тогда слой называем по запросу пользователя («фанк 100»)
    if (spec && !spec.name) spec.name = text.replace(/\s+/g, ' ').trim().slice(0, 40) || undefined;
    if (spec) { onApply?.(spec); addApplied(spec); }
    else if (!visible(full)) addMsg('Не смог собрать луп из ответа — попробуйте переформулировать (например: «техно 128, 2 такта»).', 'bot');
    log.scrollTop = log.scrollHeight;
    setBusy(false);
}

// «1 удар / 2 удара / 5 ударов», «1 такт / 2 такта»
const plural = (n: number, one: string, few: string, many: string) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? few : many; };

function addApplied(spec: LoopSpec, parent: ParentNode = log) {
    const ok = document.createElement('div'); ok.className = 'ai-applied';
    const top = document.createElement('div'); top.className = 'ai-applied-top';
    const ico = document.createElement('span'); ico.className = 'ai-applied-ico'; ico.textContent = '✓'; ico.setAttribute('aria-hidden', 'true');
    top.append(ico, Object.assign(document.createElement('span'), { textContent: 'Луп применён и запущен' }));
    const tags = document.createElement('div'); tags.className = 'ai-applied-tags';
    for (const t of [...(spec.name ? [spec.name] : []), `${spec.hits.length} ${plural(spec.hits.length, 'удар', 'удара', 'ударов')}`, `${spec.bpm} BPM`, `${spec.bars} ${plural(spec.bars, 'такт', 'такта', 'тактов')}`]) {
        const tag = document.createElement('span'); tag.className = 'ai-applied-tag'; tag.textContent = t; tags.append(tag);
    }
    ok.append(top, tags);
    parent.append(ok);
}
