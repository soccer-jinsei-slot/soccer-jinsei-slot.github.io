/* サッカー人生スロット 公開版 Service Worker
   方針：同一オリジンの GET（ページ・マニフェスト・アイコン）だけを
   キャッシュファースト＋裏側でネットワーク更新する。
   Supabase などクロスオリジンの通信には一切触らない。
   ※ ゲームを更新したら CACHE_NAME のバージョンを上げること（例: sls-pwa-v14）。 */
var CACHE_NAME = "sls-pwa-v14";
var CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE_NAME) return caches.delete(key);
        return undefined;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; // クロスオリジン（Supabase等）は素通し

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      var network = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return cached; // オフライン時はキャッシュで返す（無ければ undefined → ブラウザ既定の失敗）
      });
      return cached || network; // キャッシュがあれば即返し、裏で network が更新する
    })
  );
});
