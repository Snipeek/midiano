// Камера: превью в панели Controls, всё управление — компактными кнопками поверх прямоугольника.
// Раньше камера была полупрозрачным слоем на весь экран, затем «простынёй» контролов под превью —
// теперь сверху ряда «● Записать / ■ Остановить» и режим «Экран», снизу камера, обновление, выбор, зум.
import { record } from './record';
import { Scrubber, PanelApi } from './ui'; // готовый компонент-ползунок приложения (капсула, бегунок, моноширинное значение)

const style = document.createElement('style');
style.textContent = `
.cam{display:flex;flex-direction:column;gap:8px}
.cam-frame{position:relative;width:100%;aspect-ratio:16/9;border-radius:8px;overflow:hidden;background:var(--bg-control);border:1px solid var(--line)}
.cam-frame video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1) scale(var(--cam-zoom,1));display:none}
.cam-frame.on video{display:block}
.cam-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 12px;color:var(--dim);font:500 12px -apple-system,Arial,sans-serif;pointer-events:none}
.cam-frame.on .cam-empty{display:none}
.cam-top,.cam-bottom{position:absolute;left:6px;right:6px;display:flex;align-items:center;gap:6px;z-index:2}
.cam-top{top:6px}
.cam-bottom{bottom:6px}
/* Контролы поверх видео: родные токены панели, но с лёгкой прозрачностью, чтобы читались на картинке */
.cam-top .ui-btn{flex:0 0 auto;width:auto;height:28px;padding:0 10px;border-radius:8px;background:rgba(23,25,32,.85);color:var(--text);font-size:12px;backdrop-filter:blur(6px)}
.cam-top .ui-btn:hover{background:var(--bg-hover)}
.cam-chip{flex:0 0 auto;height:28px;padding:0 10px;border:0;border-radius:8px;background:rgba(23,25,32,.85);color:var(--text);
  font:500 12px -apple-system,Arial,sans-serif;cursor:pointer;white-space:nowrap;user-select:none;backdrop-filter:blur(6px);
  transition:background 150ms,transform 150ms cubic-bezier(.34,1.56,.64,1)}
.cam-chip:hover{background:var(--bg-hover)}
.cam-chip:active{transform:scale(.985)}
.cam-chip.on{background:var(--accent-soft);color:var(--accent)}
/* Селект камеры + обновление списка в одной капсуле (верхний ряд, по центру) */
.cam-pick{display:flex;align-items:center;height:28px;margin:0 auto;border-radius:8px;background:rgba(23,25,32,.85);backdrop-filter:blur(6px);overflow:hidden}
.cam-pick .cam-sel{flex:0 1 auto;min-width:80px;max-width:150px;height:100%;padding:0 6px 0 10px;border:0;border-radius:0;background:transparent}
.cam-pick .cam-chip{height:100%;padding:0 8px;border-radius:0;background:transparent;color:var(--muted)}
.cam-pick .cam-chip:hover{background:var(--bg-hover);color:var(--text)}
.cam-sel{flex:1 1 0;min-width:70px;max-width:120px;height:28px;padding:0 8px;border:0;border-radius:8px;background:rgba(23,25,32,.85);color:var(--text);
  font:500 12px -apple-system,Arial,sans-serif;cursor:pointer;backdrop-filter:blur(6px)}
.cam-sel:hover{background:var(--bg-hover)}
.cam-sel option{background:var(--bg-panel);color:var(--text)}
.cam-zoom{flex:1 1 0;min-width:110px;max-width:180px;justify-content:flex-end;margin-left:auto;height:28px;padding:0;border-radius:8px;background:rgba(23,25,32,.85);overflow:hidden}
.cam-zoom .ui-scrubber{height:100%;width:100%;background:transparent;border:0}
.cam-zoom .ui-scrubber .ui-label{display:none}
.cam-zoom .ui-scrubber .ui-val{font-size:11px;min-width:44px}
.cam-rec{display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:8px;background:rgba(23,25,32,.85);color:var(--text);
  font:500 12px ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;backdrop-filter:blur(6px)}
.cam-dot{width:8px;height:8px;border-radius:999px;background:#ff453a;box-shadow:0 0 8px rgba(255,69,58,.8);animation:cam-blink 1s infinite}
@keyframes cam-blink{50%{opacity:.25}}
`;
document.head.append(style);

const fmt = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const chip = (label: string, title: string, onClick: (e: MouseEvent) => void): HTMLButtonElement => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'cam-chip'; b.textContent = label; b.title = title;
    b.addEventListener('click', onClick); return b;
};
// Сообщение об ошибке getUserMedia: NotAllowedError — «нет доступа», иначе имя/message
const camError = (e: unknown): string => { const err = e as { name?: string; message?: string } | null; return err?.name === 'NotAllowedError' ? 'нет доступа' : (err?.message || 'ошибка'); };

export const setupCameraStream = (panel: PanelApi): (() => void) => {
    let currentStream: MediaStream | null = null;

    const cameraParams: { cameraId: string; availableDevices: { id: string; label: string }[] } = { cameraId: 'default', availableDevices: [] };

    // ---- Превью ----
    const videoElement = document.createElement('video');
    videoElement.autoplay = true; videoElement.muted = true; videoElement.playsInline = true;
    const empty = document.createElement('div'); empty.className = 'cam-empty'; empty.textContent = 'Камера выключена';
    const recDot = document.createElement('span'); recDot.className = 'cam-dot';
    const recText = document.createElement('span'); recText.textContent = '0:00';
    const recBadge = document.createElement('div'); recBadge.className = 'cam-rec'; recBadge.style.display = 'none'; recBadge.append(recDot, recText);
    const top = document.createElement('div'); top.className = 'cam-top';
    const bottom = document.createElement('div'); bottom.className = 'cam-bottom';
    const frame = document.createElement('div'); frame.className = 'cam-frame'; frame.append(videoElement, recBadge, top, bottom, empty);
    const box = document.createElement('div'); box.className = 'cam'; box.append(frame);

    panel.group('Камера и запись');
    panel.add(box);

    // ---- Режим записи: с экраном (как раньше) или без — камера + звук, без камеры — только звук ----
    let withScreen = true;
    const modeChip = chip('Экран', 'Записывать экран (вкл) — или без экрана: камера + звук, без камеры — только звук', () => {
        withScreen = !withScreen; modeChip.classList.toggle('on', withScreen);
    });
    modeChip.classList.add('on');

    // ---- Камера ----
    const camToggle = chip('Камера', 'Включить / выключить камеру', () => { if (currentStream) stopCurrentStream(); else void startCamera(); });
    const refreshChip = chip('↻', 'Обновить список камер', () => { void getAvailableDevices(); });
    const camSelect = document.createElement('select'); camSelect.className = 'cam-sel'; camSelect.title = 'Выбор камеры';
    camSelect.addEventListener('change', () => { cameraParams.cameraId = camSelect.value; { void startCamera(); } });
    const pick = document.createElement('div'); pick.className = 'cam-pick'; pick.append(camSelect, refreshChip);
    bottom.append(camToggle);

    // Зум превью (CSS scale поверх зеркала) — на готовом Scrubber приложения
    const zoom = document.createElement('div'); zoom.className = 'cam-zoom';
    let zoomK = 1;
    const zoomScr = Scrubber({ label: 'Зум камеры', min: 1, max: 3, step: 0.05, ticks: 0, value: 1, format: (v) => v.toFixed(2) + '×',
        onChange: (v) => { zoomK = v; frame.style.setProperty('--cam-zoom', String(v)); } });
    zoom.append(zoomScr.el); bottom.append(zoom);
    // Для записи: превью-зум — это CSS, сырая дорожка камеры его не имеет. Пишем canvas, на который
    // рисуется тот же кадр (зеркало + зум), и отдаём рекордеру поток canvas, а не камеру.
    const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
    const ctx = canvas.getContext('2d')!; // 2d-контекст есть во всех поддерживаемых браузерах
    let canvasStream: MediaStream | null = null, drawId = 0;
    const drawFrame = (): void => {
        const vw = videoElement.videoWidth, vh = videoElement.videoHeight;
        if (vw && vh) {
            // cover: заполняем кадр целиком, затем зум вокруг центра + зеркало
            const s = Math.max(canvas.width / vw, canvas.height / vh) * zoomK;
            const w = vw * s, h = vh * s;
            ctx.save();
            ctx.translate(canvas.width / 2, canvas.height / 2); ctx.scale(-1, 1);
            ctx.drawImage(videoElement, -w / 2, -h / 2, w, h);
            ctx.restore();
        }
        drawId = requestAnimationFrame(drawFrame);
    };

    const stopCurrentStream = (): void => {
        if (!currentStream) return;
        currentStream.getTracks().forEach(track => track.stop());
        currentStream = null;
        cancelAnimationFrame(drawId); canvasStream = null;
        videoElement.srcObject = null;
        frame.classList.remove('on');
        camToggle.classList.remove('on'); camToggle.textContent = 'Камера';
    };

    const startCamera = async (): Promise<void> => {
        stopCurrentStream();
        try {
            const constraints: MediaStreamConstraints = { video: { deviceId: cameraParams.cameraId === 'default' ? undefined : { exact: cameraParams.cameraId } } };
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            currentStream = stream;
            videoElement.srcObject = stream;
            videoElement.onloadedmetadata = () => {
                // canvas — в пропорции камеры, но не больше 720p (вес записи)
                const k = Math.min(1, 1280 / (videoElement.videoWidth || 1280), 720 / (videoElement.videoHeight || 720));
                canvas.width = Math.round((videoElement.videoWidth || 1280) * k);
                canvas.height = Math.round((videoElement.videoHeight || 720) * k);
                canvasStream = canvas.captureStream(30); drawFrame();
            };
            frame.classList.add('on');
            camToggle.classList.add('on'); camToggle.textContent = 'Выкл';
        } catch (error) {
            console.error('Error accessing camera:', error);
            empty.textContent = 'Камера недоступна: ' + camError(error);
        }
    };

    const getAvailableDevices = async (): Promise<void> => {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoDevices = devices.filter(device => device.kind === 'videoinput');
            cameraParams.availableDevices = videoDevices.map((device, i) => ({ id: device.deviceId, label: device.label || `Camera ${i + 1}` }));
            camSelect.innerHTML = '';
            camSelect.append(new Option('default', 'default'), ...cameraParams.availableDevices.map(d => new Option(d.label, d.id)));
            camSelect.value = cameraParams.cameraId;
            if (camSelect.value !== cameraParams.cameraId) { camSelect.value = 'default'; cameraParams.cameraId = 'default'; }
        } catch (error) {
            console.error('Error enumerating devices:', error);
        }
    };

    // ---- Запись: кнопки поверх превью сверху ----
    let recStart = 0, timer: ReturnType<typeof setInterval> | null = null;
    const recBtn = panel.button('● Записать', async () => { if (await record.start({ screen: withScreen, cameraStream: canvasStream ?? undefined })) setRec(true); });
    const stopBtn = panel.button('■ Остановить', () => { record.stop(); setRec(false); });
    recBtn.el.remove(); stopBtn.el.remove(); top.append(recBtn.el, stopBtn.el, recBadge, pick, modeChip); // pick с margin:auto — по центру
    const setRec = (on: boolean): void => {
        recBadge.style.display = on ? 'flex' : 'none';
        recBtn.show(!on); stopBtn.show(on);
        if (timer !== null) { clearInterval(timer); timer = null; }
        if (on) {
            recStart = Date.now(); recText.textContent = '0:00';
            timer = setInterval(() => { recText.textContent = fmt((Date.now() - recStart) / 1000); }, 250);
        }
    };
    setRec(false);

    void getAvailableDevices();

    return stopCurrentStream;
};
