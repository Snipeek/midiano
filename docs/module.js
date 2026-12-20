const player = new URL('./?embed', import.meta.url);
const el = (type, props) => ({ $$typeof: Symbol.for('react.transitional.element'), type, key: type, props, _owner: null, _store: {} });

export default function Midiano({ view, entity, track, contentEditable, onChange, data, openTask, auth, ui }) {
    if (view === 'preview') {
        return el('span', {
            className: 'midiano-preview',
            children: track ? `${track.kind === 'song' ? 'Песня' : 'Луп'} · ${track.value.bpm} BPM` : 'Пустой трек',
        });
    }

    const id = entity?.type === 'task' && entity.id != null ? String(entity.id) : null;
    const readOnly = id === null || !contentEditable || !onChange;
    const frameElement = el('iframe', {
        className: 'midiano-player',
        title: 'Midiano',
        src: player.href,
        allow: 'midi; autoplay; fullscreen',
        ref(frame) {
            if (!frame) return;
            const selection = { type: 'midiano:select', id, readOnly, data: id === null ? null : track ?? null };
            const select = () => {
                frame.contentWindow.postMessage(selection, player.origin);
                frame.midianoSelection = JSON.stringify(selection);
            };
            const receive = (event) => {
                if (event.origin !== player.origin || event.source !== frame.contentWindow) return;
                const message = event.data;
                if (message?.type === 'midiano:ready') select();
                if (readOnly || message?.type !== 'midiano:save' || message.id !== id) return;
                // Возврат своей правки из редактора не должен перезапускать воспроизведение.
                selection.data = message.data;
                frame.midianoSelection = JSON.stringify(selection);
                onChange({ track: message.data });
            };
            window.addEventListener('message', receive);
            if (frame.midianoSelection && frame.midianoSelection !== JSON.stringify(selection)) select();
            return () => window.removeEventListener('message', receive);
        },
    });

    if (id !== null || !auth?.user || !data?.create || !openTask) return frameElement;
    const create = () => {
        const name = window.prompt('Название трека')?.trim();
        if (!name) return;
        const task = data.create({
            type: 'task',
            text: [name, null],
            entities: [{ type: 'module', url: new URL('./module', player).href, app: 'midiano' }],
        });
        openTask(task);
    };
    return el('div', {
        children: [
            el('button', { type: 'button', className: ui?.button?.(), onClick: create, children: '+ Создать трек' }),
            frameElement,
        ],
    });
}
