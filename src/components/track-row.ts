type TrackRowOptions = {
    kind: 'loop' | 'song';
    id: number;
    name: string;
    title: string;
    active: boolean;
    marker: HTMLElement;
    metadata: { short: string; full: string };
    showStopIcon: boolean;
    playbackLabel: string;
    onPlayback: () => void | Promise<void>;
    onActivate: () => void | Promise<void>;
    onContextMenu: (x: number, y: number) => void;
};

export function createTrackRow(options: TrackRowOptions): HTMLElement {
    const row = document.createElement('div');
    row.classList.add('ui-layer');
    if (options.kind === 'song') {
        row.classList.add('ui-layer-song');
        row.dataset.song = String(options.id);
    } else {
        row.dataset.id = String(options.id);
    }
    row.classList.toggle('ui-layer-active', options.active);
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.title = options.title;

    const header = document.createElement('div');
    header.className = 'ui-layer-top';
    const name = document.createElement('span');
    name.className = 'ui-layer-name';
    name.textContent = options.name;
    const metadata = document.createElement('span');
    metadata.className = 'ui-layer-meta';
    metadata.textContent = options.metadata.short;
    metadata.title = options.metadata.full;
    const playback = document.createElement('button');
    playback.type = 'button';
    playback.className = options.showStopIcon ? 'ui-layer-play ui-layer-play-on' : 'ui-layer-play';
    playback.setAttribute('aria-label', options.playbackLabel);
    playback.addEventListener('click', (event) => {
        event.stopPropagation();
        void options.onPlayback();
    });
    const preview = document.createElement('canvas');
    preview.className = 'ui-loop-bar';
    const details = document.createElement('div');
    details.className = 'ui-layer-main';
    details.append(name, metadata);
    options.marker.setAttribute('aria-hidden', 'true');
    preview.setAttribute('aria-hidden', 'true');
    header.append(options.marker, details, playback);
    row.append(header, preview);

    row.addEventListener('click', (event) => {
        if ((event.target as HTMLElement).closest('input, button')) return;
        void options.onActivate();
    });
    row.addEventListener('keydown', (event) => {
        if (event.target !== row) return;
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            void options.onActivate();
        }
        if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
            event.preventDefault();
            options.onContextMenu(0, row.getBoundingClientRect().top);
        }
    });
    row.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        options.onContextMenu(event.clientX, event.clientY);
    });
    return row;
}
