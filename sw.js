/* サッカー人生スロット 公開版 Service Worker
   方針：同一オリジンの GET（ページ・マニフェスト・アイコン・share/ogp）と
   Google Fonts だけをキャッシュファースト＋裏側でネットワーク更新する。
   Supabase などその他のクロスオリジン通信には一切触らない。
   ・裏側更新は event.waitUntil() で延命し、途中で打ち切られないようにする。
   ・"./" と "./index.html"、クエリ付きURLは正規キーに寄せて二重管理しない。
   ・install は資産ごとに個別キャッシュし、1件失敗しても SW 自体は有効化する。
   ・install/裏側更新の取得は HTTP キャッシュを経由しない（古い index を取り込まない）。
   ※ ゲームを更新したら CACHE_NAME のバージョンを上げること（例: sls-pwa-v23）。 */
var CACHE_NAME = "sls-pwa-v23";
var CORE_ASSETS = [
  "./index.html",
  "./share.html",
  "./ogp.png",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(CORE_ASSETS.map(function (asset) {
        var req = new Request(asset, { cache: "reload" });
        return fetch(req).then(function (res) {
          if (res && res.ok) return cache.put(asset, res);
          return undefined;
        }).catch(function () { return undefined; }); /* 1件失敗しても install を失敗させない */
      }));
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

/* 同一オリジンURLを正規キャッシュキーへ寄せる。
   ルート / index.html / クエリ付きはすべて ./index.html として扱う。 */
function canonicalKey(url) {
  var path = url.pathname;
  if (path === "/" || /\/$/.test(path) || /\/index\.html$/.test(path)) {
    return new URL("./index.html", self.registration.scope).href;
  }
  var clean = new URL(url.href);
  clean.search = "";
  clean.hash = "";
  return clean.href;
}
function isFontUrl(url) {
  return url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  var sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !isFontUrl(url)) return; /* Supabase等は素通し */

  var key = sameOrigin ? canonicalKey(url) : url.href;
  var isHtml = sameOrigin && (/\.html$/.test(new URL(key).pathname));
  /* 裏側更新: HTMLは HTTP キャッシュを再検証し、古い版を取り込まない */
  var network = fetch(req, isHtml ? { cache: "no-cache" } : undefined).then(function (res) {
    if (res && (res.ok || res.type === "opaque")) {
      var copy = res.clone();
      return caches.open(CACHE_NAME).then(function (cache) {
        return cache.put(key, copy);
      }).then(function () { return res; }, function () { return res; });
    }
    return res;
  });
  /* respondWith の解決後も裏側 fetch/put が打ち切られないよう延命する */
  event.waitUntil(network.then(function () {}, function () {}));

  event.respondWith(
    caches.match(key).then(function (cached) {
      if (cached) return cached; /* キャッシュ即返し、裏で network が更新する */
      return network.catch(function () {
        /* オフラインで未キャッシュ: ナビゲーションは本体へ寄せる */
        if (req.mode === "navigate") return caches.match(new URL("./index.html", self.registration.scope).href);
        return Response.error();
      });
    })
  );
});
