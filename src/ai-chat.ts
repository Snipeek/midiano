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
  background:var(--bg-panel);border:1px solid var(--line-strong);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.5);
  display:flex;flex-direction:column;gap:8px;font:13px/1.3 -apple-system,"Helvetica Neue",Arial,sans-serif}
.ui-gear-pop[hidden]{display:none}
/* В режиме чата прячем только кнопки списка; сам список показывает обсуждаемый и активный слой */
.ui-chat-mode > .ui-layer-btns{display:none !important}
/* Шапка чата («← Назад» + название лупа) встраивается в голову панели «Дорожки»: в режиме чата
   она заменяет заголовок «Дорожки», ⚙ и «остров» настроек; в теле остаются строки лупов и диалог */
.ui-panel.ui-chat-mode .ui-panel-head > span,.ui-panel.ui-chat-mode .ui-gear,.ui-panel.ui-chat-mode .ui-island-wrap{display:none !important}
.ai-head{display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:10px;flex:1 1 auto;min-width:0}
.ai-back{flex:0 0 auto;white-space:nowrap;height:30px;padding:0 12px 0 8px;border:0;border-radius:8px;background:var(--bg-control,#171a21);color:var(--text,#e6e8ef);cursor:pointer;
  font:600 13px -apple-system,Arial,sans-serif;display:inline-flex;align-items:center;gap:6px}
.ai-back:hover{background:var(--bg-hover,#1a1d26)}
.ai-head-text{min-width:0;flex:1}
.ai-head-title{font-weight:600;font-size:13px;letter-spacing:normal;text-transform:none;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* Сообщения — как в Telegram: пузыри с хвостиком, свои справа (цвет), собеседник слева (тёмный) */
/* Переписка занимает всё свободное место панели, сообщения прижаты к низу (как в мессенджере), поле ввода — под ней */
.ai-log{flex:1 1 auto;min-height:140px;max-height:none;overflow-y:auto;padding:6px 2px 10px;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;scrollbar-width:thin}
.ai-msg{position:relative;max-width:86%;padding:7px 11px 8px;border-radius:16px;white-space:pre-wrap;word-break:break-word;line-height:1.4;font-size:13.5px}
.ai-msg + .ai-msg{margin-top:6px}
.ai-user{align-self:flex-end;background:var(--accent,#3b6fe0);color:#10141c;border-bottom-right-radius:4px}
.ai-user::after{content:'';position:absolute;right:-6px;bottom:0;border:8px solid transparent;border-left-color:var(--accent,#3b6fe0);border-left-width:10px;border-bottom-width:10px;border-top-width:0}
.ai-bot{align-self:flex-start;background:var(--bg-control,#1f232d);color:var(--text,#e6e8ef);border:1px solid var(--line,#2a2f3b);border-bottom-left-radius:4px}
.ai-bot::before{content:'';position:absolute;left:-6px;bottom:0;border:8px solid transparent;border-right-color:#1f232d;border-right-width:10px;border-bottom-width:10px;border-top-width:0}
.ai-bot.ai-err{border-color:#b4423a;color:#ff9d94}
/* «Луп применён» — зелёная карточка: заголовок + отдельные бейджи с параметрами */
.ai-applied{align-self:stretch;display:flex;flex-direction:column;gap:7px;margin-top:8px;padding:10px 12px;border-radius:14px;
  background:linear-gradient(180deg,rgba(74,222,128,.16),rgba(74,222,128,.08));border:1px solid rgba(74,222,128,.35);color:#c4f5d6;
  font:500 12px/1.35 -apple-system,Arial,sans-serif}
.ai-applied-top{display:flex;align-items:center;gap:8px;font-weight:600;font-size:12.5px;color:#a9f0c3}
.ai-applied-ico{flex:0 0 auto;width:18px;height:18px;border-radius:50%;background:#4ade80;color:#06281a;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:800}
.ai-applied-tags{display:flex;flex-wrap:wrap;gap:6px;padding-left:26px}
.ai-applied-tag{padding:2px 9px;border-radius:999px;background:rgba(74,222,128,.14);border:1px solid rgba(74,222,128,.25);font:600 11px/1.5 ui-monospace,Menlo,monospace;color:#d9fbe6}

/* Поле ввода — как в ChatGPT: одна капсула, внутри textarea и круглая кнопка ↑ */
.ai-input{display:flex;align-items:flex-end;gap:8px;padding:6px 6px 6px 14px;border-radius:24px;border:1px solid var(--line,#2a2f3b);
  background:var(--bg-control,#171a21);transition:border-color 150ms}
.ai-input:focus-within{border-color:var(--accent,#4c7dff)}
.ai-input textarea{flex:1;min-width:0;min-height:20px;max-height:120px;padding:6px 0;border:0;background:transparent;color:var(--text,#e6e8ef);font:400 13px/20px -apple-system,Arial,sans-serif;
  outline:none;resize:none;overflow-y:auto}
.ai-input textarea::placeholder{color:var(--muted,#8b8f9c)}
.ai-send{flex:0 0 auto;width:30px;height:30px;border:0;border-radius:50%;background:var(--accent,#4c7dff);color:#10141c;cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center}
.ai-send svg{width:16px;height:16px}
.ai-send:disabled{background:var(--bg-control,#2a2f3b);color:var(--muted,#8b8f9c);cursor:default}
.ai-hint{margin-top:6px;color:var(--muted,#8b8f9c);font-size:11px}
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
    busy = b; sendBtn.disabled = b; sendBtn.innerHTML = ICON; sendBtn.classList.toggle('ai-busy', b);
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
    head.innerHTML = `<button class="ai-back" type="button">← Назад</button><div class="ai-head-text"><div class="ai-head-title"></div></div>`;
    const root = document.createElement('div'); root.className = 'ai-view'; root.hidden = true;
    root.innerHTML = `
      <div class="ai-log"></div>
      <div class="ai-input"><textarea placeholder="Трек или жанр…" rows="1"></textarea>
        <button class="ai-send" type="button" aria-label="Отправить">${ICON}</button></div>
      <div class="ai-hint">Назовите трек или жанр — «похоже на Billie Jean», «техно 128» — луп применится к слою и запустится.</div>`;
    log = root.querySelector('.ai-log')!;
    input = root.querySelector('textarea')!;
    sendBtn = root.querySelector('.ai-send')!;
    const title = head.querySelector('.ai-head-title') as HTMLElement;
    input.addEventListener('input', fit);
    head.querySelector('.ai-back')!.addEventListener('click', onBack);
    sendBtn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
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
    const ico = document.createElement('span'); ico.className = 'ai-applied-ico'; ico.textContent = '✓';
    top.append(ico, Object.assign(document.createElement('span'), { textContent: 'Луп применён и запущен' }));
    const tags = document.createElement('div'); tags.className = 'ai-applied-tags';
    for (const t of [...(spec.name ? [spec.name] : []), `${spec.hits.length} ${plural(spec.hits.length, 'удар', 'удара', 'ударов')}`, `${spec.bpm} BPM`, `${spec.bars} ${plural(spec.bars, 'такт', 'такта', 'тактов')}`]) {
        const tag = document.createElement('span'); tag.className = 'ai-applied-tag'; tag.textContent = t; tags.append(tag);
    }
    ok.append(top, tags);
    parent.append(ok);
}
