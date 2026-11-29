import { Destination, context } from 'tone';

export type RecordOpts = { screen?: boolean; cameraStream?: MediaStream };

let mediaStreamDest: MediaStreamAudioDestinationNode | undefined, recorder: MediaRecorder | undefined, ownedTracks: MediaStreamTrack[] = [], keepAlive: OscillatorNode | null = null;
const stopKeepAlive = (): void => { try { keepAlive?.stop(); } catch (e) { /* уже остановлен */ } keepAlive = null; };

export const record = {
    // opts.screen: true — захват экрана; false — камера (cameraStream), а без неё — только звук Tone
    start: async (opts: RecordOpts = {}): Promise<boolean> => {
      const screen = opts.screen !== false;
      try {
        // 1. Видео: экран или камера
        let videoTracks: MediaStreamTrack[] = [];
        ownedTracks = [];
        if (screen) {
          // Звук НЕ запрашиваем у экрана: Tone пишется напрямую через WebAudio (mediaStreamDest ниже),
          // а «системный звук» добавил бы вторую копию с колонок с задержкой вывода (Bluetooth 150–250 мс) —
          // она и звучит как «аудио отстаёт от картинки»
          const screenStream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false
          });
          videoTracks = screenStream.getVideoTracks();
          ownedTracks = [...screenStream.getTracks()]; // гасим при остановке — иначе индикатор записи остаётся в браузере
        } else if (opts.cameraStream) {
          videoTracks = opts.cameraStream.getVideoTracks(); // камера не наша: дорожки не трогаем
        }
        const audioOnly = videoTracks.length === 0;

        // 2. Звук Tone. Контекст обязан работать ДО старта рекордера: пока он приостановлен
        // (оверлей «press to start»), дорожка mediaStreamDest не выдаёт данные, аудио начинается позже
        // видео, а MP4-муксер Chrome ставит ему метку 0 — весь звук уезжает на секунды раньше картинки.
        if (context.state !== 'running') await context.resume();
        mediaStreamDest = context.createMediaStreamDestination();

        // 3. Подключаем Tone.js
        Destination.connect(mediaStreamDest);
        // «Keep-alive»: Chrome не выдаёт данные с MediaStreamDest, пока граф молчит — первая порция
        // аудио появляется только с первым ударом, а MP4-муксер ставит ей метку 0 (звук уезжал на 12–17 с
        // раньше картинки). Неслышимый синус 20 Гц прямо в dest (не в колонки) держит дорожку с t=0.
        keepAlive = context.createOscillator();
        const kaGain = context.createGain(); kaGain.gain.value = 1e-4;
        keepAlive.frequency.value = 20; keepAlive.connect(kaGain).connect(mediaStreamDest); keepAlive.start();

        // 4. Смешиваем потоки
        const mixedStream = new MediaStream([
          ...videoTracks,
          ...mediaStreamDest.stream.getAudioTracks()
        ]);

        // 5. Контейнер: просим MP4 (Chrome 126+, Safari); если браузер не умеет — WebM как раньше
        const candidates = audioOnly ? [
          'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm',
        ] : [
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/mp4;codecs=avc1,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ];
        const fallback = audioOnly ? 'audio/webm' : 'video/webm';
        const mimeType = candidates.find((t) => MediaRecorder.isTypeSupported(t)) || fallback;
        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';

        recorder = new MediaRecorder(mixedStream, {
          mimeType,
          audioBitsPerSecond: 128000,
          ...(audioOnly ? {} : { videoBitsPerSecond: 2500000 })
        });

        const chunks: Blob[] = [];
        recorder.ondataavailable = (e: BlobEvent) => chunks.push(e.data);
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `tonejs-recording-${new Date().toISOString()}.${ext}`;
          a.click();
        };

        recorder.start(1000); // Записываем сегменты каждую секунду
        console.log(`Recording started with Tone.js audio (${mimeType})`);
        return true;

      } catch (error) {
        console.error("Recording error:", error);
        stopKeepAlive();
        ownedTracks.forEach(t => t.stop()); ownedTracks = [];
        if (mediaStreamDest) Destination.disconnect(mediaStreamDest);
        return false; // пользователь отменил выбор экрана или доступ запрещён — запись не идёт
      }
    },

    stop: (): void => {
      stopKeepAlive();
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
        if (mediaStreamDest) Destination.disconnect(mediaStreamDest);
        // Гасим только захваченный экран/звук системы — дорожки камеры не наши
        ownedTracks.forEach(t => t.stop());
        ownedTracks = [];
        console.log("Recording stopped");
      }
    }
};
