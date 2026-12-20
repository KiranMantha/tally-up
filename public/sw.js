const CACHE = 'splitwise-v1';

// cache the page and its bundles on install, so the first visit is enough to work offline
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const page = await (await fetch('/')).text();
      const cache = await caches.open(CACHE);
      await cache.addAll(['/', '/favicon.svg', ...(page.match(/\/assets\/[^"]+/g) ?? [])]);
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // data requests are never cached; the app keeps its own copy
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // every page is the same file, stored under '/'
      const key = request.mode === 'navigate' ? '/' : request;
      // bundle names change with their content, so a cached one is never stale
      const cached = url.pathname.startsWith('/assets/') && (await cache.match(key, { ignoreVary: true }));
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(key, response.clone());
        return response;
      } catch {
        return (await cache.match(key, { ignoreVary: true })) ?? Response.error();
      }
    })(),
  );
});
