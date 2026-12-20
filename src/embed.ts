import { start } from 'tone';
import type { LoopSnapshot } from './domain/hit';
import type { Song } from './domain/song';
import { barSeconds } from './domain/tempo';
import { loop, loopClear, loopPlay, loopSelect, loopSnapshot, loopStop, loopToggle, onLoopChange } from './loop';
import { parseMidiFile } from './midi-import';
import { onPracticeChange, practiceActive, practiceStart, practiceStop } from './practice';
import { Button } from './ui';

const origin = 'http://localhost:6539';
type Track = { kind: 'loop'; value: LoopSnapshot } | { kind: 'song'; value: Song };
type Selection = { readOnly?: boolean; id: string | null; data: Track | null };

export function createEmbeddedTrack(setBpm: (bpm: number) => void) {
    let selection: Selection | undefined;
    const save = (data: Track) => {
        if (selection?.id == null || selection.readOnly) return;
        selection.data = data;
        parent.postMessage({ type: 'midiano:save', id: selection.id, data }, origin);
    };

    const controls = document.createElement('div');
    controls.className = 'track-controls';
    const play = Button('', async () => {
        const current = selection;
        if (current?.data?.kind === 'song') {
            practiceStart(current.data.value);
        } else if (loop.state !== 'idle') loopStop(false);
        else {
            await start();
            if (selection === current) loopPlay();
        }
    });
    const midi = Button('Импорт MIDI', () => {
        const current = selection;
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.mid,.midi,audio/midi';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file || current?.id == null) return;
            try {
                const { song, drumHits, bpm } = await parseMidiFile(file);
                if (current !== selection) return;
                if (!song && !drumHits.length) throw new Error('В файле нет доступных нот');
                const bar = barSeconds(bpm);
                const data: Track = song ? { kind: 'song', value: song } : {
                    kind: 'loop',
                    value: { hits: drumHits, bpm, length: Math.ceil((drumHits[drumHits.length - 1].offset + 0.01) / bar) * bar },
                };
                select({ id: current.id, data });
                save(data);
            } catch (error) {
                if (current === selection) alert('Ошибка импорта MIDI: ' + error);
            }
        };
        input.click();
    });
    controls.append(play.el, midi.el);
    document.body.append(controls);

    const render = () => {
        const song = selection?.data?.kind === 'song';
        controls.style.display = selection?.id == null ? 'none' : 'flex';
        play.show(song ? !practiceActive() : !!loop.hits.length || loop.state === 'rec');
        play.setLabel(song ? '▶ По нотам' : loop.state === 'idle' ? '▶ Играть' : '■ Стоп');
        midi.show(!selection?.readOnly && loop.state !== 'rec');
    };
    const isLoop = () => selection?.id != null && !selection.readOnly && selection.data?.kind !== 'song';
    onPracticeChange(render);
    onLoopChange(() => {
        render();
        if (!isLoop() || loop.state === 'rec' || (!selection?.data && !loop.hits.length)) return;
        const value = loopSnapshot();
        if (JSON.stringify(value) !== JSON.stringify(selection?.data?.value)) save({ kind: 'loop', value });
    });

    function select(next: Selection) {
        loopStop(false);
        // Загрузка и установка темпа сами вызывают onLoopChange. Сохраняем только действия музыканта.
        selection = undefined;
        practiceStop();
        const data = next.data;
        if (data?.kind === 'loop') loopSelect(data.value);
        else loopClear();
        if (data) setBpm(data.value.bpm);
        if (data?.kind === 'song') practiceStart(data.value);
        selection = next;
        render();
    }

    render();
    window.addEventListener('message', (event: MessageEvent<Selection & { type: string }>) => {
        if (event.source !== parent || event.origin !== origin || event.data?.type !== 'midiano:select') return;
        const { id, data, readOnly } = event.data;
        if (id === null || typeof id === 'string') select({ id, readOnly, data: id === null ? null : data });
    });
    parent.postMessage({ type: 'midiano:ready' }, origin);

    return {
        get: () => ({ visible: isLoop(), recording: loop.state === 'rec' }),
        toggle: async () => {
            const current = selection;
            await start();
            if (selection !== current || !isLoop()) return;
            if (loop.state === 'idle' && loop.hits.length) loopPlay();
            loopToggle();
        },
    };
}
