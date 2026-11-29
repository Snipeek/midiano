// Модалка импорта: одна точка входа для MIDI / MP3 / MP4 и любого другого файла.
// Перетаскивание или выбор файла; тип определяется автоматически (по расширению, MIME и сигнатуре).
const el = (tag: string, cls?: string, text?: string | null): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export type ImportKind = 'midi' | 'audio' | 'video' | 'unknown';
export type ImportHandler = (file: File, kind: ImportKind, onProgress: (text: string) => void) => Promise<string>;

const MIDI_EXT = /\.(mid|midi|rmi|rmi2)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|m4b|aac|flac|wma|opus|webm|aif|aiff)$/i;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|3gp|ogv)$/i;

/** Определить тип файла: расширение → MIME → сигнатура (первые байты). */
export async function classifyFile(file: File): Promise<ImportKind> {
    if (MIDI_EXT.test(file.name) || file.type === 'audio/midi' || file.type === 'audio/x-midi') return 'midi';
    if (AUDIO_EXT.test(file.name) || file.type.startsWith('audio/')) return 'audio';
    if (VIDEO_EXT.test(file.name) || file.type.startsWith('video/')) return 'video';
    // Без расширения/незнакомое — смотрим байты
    try {
        const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
        const ascii = (i: number, n: number) => String.fromCharCode(...head.slice(i, i + n));
        if (ascii(0, 4) === 'MThd' || (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'RMID')) return 'midi';
        if (ascii(0, 3) === 'ID3' || ascii(0, 4) === 'RIFF' || ascii(0, 4) === 'OggS' || ascii(0, 4) === 'fLaC' || ascii(0, 4) === 'FORM') return 'audio';
        if (ascii(4, 4) === 'ftyp') return 'video'; // MP4/MOV контейнер
    } catch { /* не читается — попробуем как аудио */ }
    return 'unknown';
}

export function createImportModal(handler: ImportHandler): { open: () => void; el: HTMLElement } {
    const input = el('input') as HTMLInputElement;
    input.type = 'file'; input.multiple = true; input.hidden = true;
    input.setAttribute('aria-label', 'Файлы для импорта');
    // Без accept: «можно всё», тип определяем сами
    const results = el('div', 'ui-imp-results');
    const zoneText = el('div', 'ui-imp-text', 'Перетащите файлы сюда или нажмите, чтобы выбрать');
    const zoneHint = el('div', 'ui-imp-hint', 'MIDI — точно · MP3, WAV, M4A — распознание мелодии · MP4, MOV — звук из видео');
    const zone = el('div', 'ui-imp-zone');
    zone.tabIndex = 0; zone.setAttribute('role', 'button');
    zone.append(zoneText, zoneHint);
    const closeBtn = el('button', 'ui-imp-close', 'Закрыть') as HTMLButtonElement;
    const box = el('div', 'ui-imp-box');
    box.append(el('div', 'ui-imp-title', 'Импорт файла'), zone, results, closeBtn);
    const overlay = el('div', 'ui-imp');
    overlay.hidden = true;
    overlay.append(box);

    let busy = false;
    const process = async (files: File[]): Promise<void> => {
        if (!files.length || busy) return;
        busy = true; zone.classList.add('ui-imp-zone-busy'); zoneText.textContent = 'Обработка…';
        try {
            for (const f of files) {
                let row = el('div', 'ui-imp-row');
                const name = el('span', 'ui-imp-name', f.name), msg = el('span', 'ui-imp-msg', 'определяю тип…');
                row.append(name, msg); results.append(row); results.scrollTop = results.scrollHeight;
                try {
                    const kind = await classifyFile(f);
                    const text = await handler(f, kind, (t) => { msg.textContent = t; });
                    msg.textContent = text;
                } catch (e) {
                    console.warn('Импорт: не удалось обработать файл', e);
                    row.classList.add('ui-imp-err');
                    msg.textContent = `ошибка: ${(e as Error)?.message || e}`;
                }
            }
        } finally {
            busy = false; zone.classList.remove('ui-imp-zone-busy'); zoneText.textContent = 'Перетащите файлы сюда или нажмите, чтобы выбрать';
        }
    };

    zone.addEventListener('click', () => { if (!busy) input.click(); });
    zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => { const fs = [...input.files ?? []]; input.value = ''; void process(fs); });
    // Драг-н-дроп: на зону и на всю модалку (чтобы не промахнуться), подсветка при входе
    let dragDepth = 0;
    const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    overlay.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; zone.classList.add('ui-imp-zone-over'); });
    overlay.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } });
    overlay.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; zone.classList.remove('ui-imp-zone-over'); } });
    overlay.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault(); dragDepth = 0; zone.classList.remove('ui-imp-zone-over');
        const fs = [...(e.dataTransfer?.files ?? [])];
        void process(fs);
    });
    const close = (): void => { overlay.hidden = true; };
    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !overlay.hidden) close(); });
    // Не даём браузеру открыть брошенный файл, если промахнулись мимо модалки
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });

    return { open: () => { results.replaceChildren(); overlay.hidden = false; }, el: overlay };
}
