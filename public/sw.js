// Кэш сэмплов soundfont в Cache Storage (Stale-While-Revalidate).
// GitHub Pages отдаёт mp3 с max-age=600, поэтому HTTP-кэш браузера живёт ~10 минут,
// а этот кэш — до ручной очистки. Перехватывает fetch Tone.js прозрачно.
const CACHE = 'midiano-samples-v1';
const SAMPLE_HOSTS = ['gleitz.github.io', 'raw.githubusercontent.com', 'tonejs.github.io'];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const isSample = SAMPLE_HOSTS.includes(url.hostname) && /\.(mp3|ogg|wav|json)$/.test(url.pathname);
  if (!isSample || e.request.method !== 'GET') return;

  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request);
      // Фоново обновляем копию, если ей больше недели
      const network = fetch(e.request)
        .then((res) => {
          if (res.ok || res.type === 'opaque') cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => null);
      if (cached) {
        const age = Date.now() - new Date(cached.headers.get('date') || 0).getTime();
        if (age < 7 * 24 * 3600 * 1000) return cached;
      }
      return (await network) || cached || Response.error();
    })
  );
});
