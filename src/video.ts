// Камера: квадратное превью в панели Controls + управление записью экрана рядом.
// Раньше камера была полупрозрачным слоем на весь экран — теперь она живёт в «квадратике»,
// и оттуда же запускается/останавливается запись (экран + звук Tone, см. record.ts).
import { record } from './record';

const style = document.createElement('style');
style.textContent = `
.cam{display:flex;flex-direction:column;gap:8px}
.cam-frame{position:relative;width:100%;aspect-ratio:16/9;border-radius:10px;overflow:hidden;background:var(--bg-control);border:1px solid var(--line)}
.cam-frame video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1) scale(var(--cam-zoom,1));display:none}
.cam-frame.on video{display:block}
.cam-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 12px;color:#888;font:500 12px -apple-system,Arial,sans-serif}
.cam-frame.on .cam-empty{display:none}
.cam-rec{position:absolute;bottom:8px;left:8px;display:none;align-items:center;gap:6px;padding:2px 8px;border-radius:6px;background:rgba(0,0,0,.55);color:#fff;font:500 12px -apple-system,Arial,sans-serif}
.cam-rec.on{display:flex}
.cam-dot{width:8px;height:8px;border-radius:50%;background:#ff453a;animation:cam-blink 1s infinite}
@keyframes cam-blink{50%{opacity:.25}}
.cam-row{position:absolute;left:6px;right:6px;top:6px;display:flex;gap:6px}.cam-row .ui-btn{flex:1;background:rgba(0,0,0,.55);color:#fff}
`;
document.head.append(style);

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export const setupCameraStream = (panel) => {
    let currentStream = null;

    const cameraParams = { cameraId: 'default', availableDevices: [] };

    // ---- Квадрат превью ----
    const videoElement = document.createElement('video');
    videoElement.autoplay = true; videoElement.muted = true; videoElement.playsInline = true;
    const empty = document.createElement('div'); empty.className = 'cam-empty'; empty.textContent = 'Камера выключена';
    const recDot = document.createElement('span'); recDot.className = 'cam-dot';
    const recText = document.createElement('span'); recText.textContent = '0:00';
    const recBadge = document.createElement('div'); recBadge.className = 'cam-rec'; recBadge.append(recDot, recText);
    const frame = document.createElement('div'); frame.className = 'cam-frame'; frame.append(videoElement, recBadge, empty);
    const box = document.createElement('div'); box.className = 'cam'; box.append(frame);

    panel.group('Камера и запись');
    panel.add(box);

    const stopCurrentStream = () => {
        if (!currentStream) return;
        currentStream.getTracks().forEach(track => track.stop());
        currentStream = null;
        videoElement.srcObject = null;
        frame.classList.remove('on');
        camToggle.setLabel('Включить камеру');
    };

    const startCamera = async () => {
        stopCurrentStream();
        try {
            const constraints = { video: { deviceId: cameraParams.cameraId === 'default' ? undefined : { exact: cameraParams.cameraId } } };
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            currentStream = stream;
            videoElement.srcObject = stream;
            frame.classList.add('on');
            camToggle.setLabel('Выключить камеру');
        } catch (error) {
            console.error('Error accessing camera:', error);
            empty.textContent = 'Камера недоступна: ' + (error?.name === 'NotAllowedError' ? 'нет доступа' : (error?.message || 'ошибка'));
        }
    };

    const getAvailableDevices = async () => {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoDevices = devices.filter(device => device.kind === 'videoinput');
            cameraParams.availableDevices = videoDevices.map((device, i) => ({ id: device.deviceId, label: device.label || `Camera ${i + 1}` }));
            camSelect.setOptions([{ value: 'default', label: 'default' }, ...cameraParams.availableDevices.map(d => ({ value: d.id, label: d.label }))]);
        } catch (error) {
            console.error('Error enumerating devices:', error);
        }
    };

    // ---- Управление камерой ----
    const camSelect = panel.select('Камера', [{ value: 'default', label: 'default' }], cameraParams.cameraId,
        (v) => { cameraParams.cameraId = v; startCamera(); });
    const camToggle = panel.button('Включить камеру', () => currentStream ? stopCurrentStream() : startCamera());
    panel.button('Обновить список камер', () => getAvailableDevices());
    // Зум превью (CSS scale поверх зеркала)
    panel.scrubber({ label: 'Зум камеры', min: 1, max: 3, step: 0.05, ticks: 0, value: 1, format: (v) => v.toFixed(2) + '×',
        onChange: (v) => frame.style.setProperty('--cam-zoom', v) });

    // ---- Режим записи: с экраном (как раньше) или без — камера + звук, без камеры — только звук ----
    let withScreen = true;
    panel.toggle('Записывать экран', withScreen, (v) => { withScreen = v; });

    let recStart = 0, timer = null;
    const row = document.createElement('div'); row.className = 'cam-row'; frame.append(row); // кнопки записи — поверх квадрата снизу
    const recBtn = panel.button('● Записать', async () => { if (await record.start({ screen: withScreen, cameraStream: currentStream })) setRec(true); });
    const stopBtn = panel.button('■ Остановить', () => { record.stop(); setRec(false); });
    recBtn.el.remove(); stopBtn.el.remove(); row.append(recBtn.el, stopBtn.el); // кнопки — в ряд под превью
    const setRec = (on) => {
        recBadge.classList.toggle('on', on);
        recBtn.show(!on); stopBtn.show(on);
        clearInterval(timer); timer = null;
        if (on) {
            recStart = Date.now(); recText.textContent = '0:00';
            timer = setInterval(() => { recText.textContent = fmt((Date.now() - recStart) / 1000); }, 250);
        }
    };
    setRec(false);

    getAvailableDevices();

    return stopCurrentStream;
};
