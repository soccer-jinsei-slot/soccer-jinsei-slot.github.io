/* サッカー人生スロット 公開版 Service Worker
   方針：同一オリジンの GET（ページ・マニフェスト・アイコン・share/ogp）と
   Google Fonts だけを扱う。Supabase などその他のクロスオリジン通信には触らない。
   ・HTML（index/share）はキャッシュ即返し＋裏側で再検証して更新する。
   ・アイコン・ogp・manifest・フォントはキャッシュ優先で、裏側の再取得はしない
     （版が変われば CACHE_NAME の更新で取り直される）。
   ・install は index.html の取得に失敗したら失敗扱いにし、新SWを有効化しない。
     旧SW・旧キャッシュがそのまま残るので、オフラインで開ける旧版を失わない。
     index 以外の資産は1件失敗しても install を止めない。
   ・activate は新キャッシュに index.html があるときだけ旧キャッシュを消す。
   ・"./" と "./index.html"、クエリ付きURLは正規キーに寄せて二重管理しない。
     未知のパス（末尾スラッシュ含む）は index.html に寄せない。
   ・opaque（中身を確認できない）応答はキャッシュしない（エラー応答の固定化防止）。
   ※ ゲームを更新したら CACHE_NAME のバージョンを上げること（例: sls-pwa-v23）。 */
var CACHE_NAME = "sls-pwa-v61";
/* Google Fonts は版ごとに消える本体キャッシュとは別の固定キャッシュに置く。
   更新(activate)で旧キャッシュを消してもフォントが失われず、
   オフライン再読み込みでもフォールバック表示にならない */
var FONT_CACHE = "sls-fonts-v1";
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
    caches.has(CACHE_NAME).then(function (cacheExisted) {
    return caches.open(CACHE_NAME).then(function (cache) {
      var indexOk = false;
      return Promise.all(CORE_ASSETS.map(function (asset) {
        var req = new Request(asset, { cache: "reload" });
        return fetch(req).then(function (res) {
          if (res && res.ok) {
            /* put が完了してから成功扱いにする（容量不足で index だけ
               保存できていない新版を有効化しない） */
            return cache.put(asset, res).then(function () {
              if (asset === "./index.html") indexOk = true;
            });
          }
          return undefined;
        }).catch(function () { return undefined; });
      })).then(function () {
        /* 本体が取れていない新版を有効化すると、旧キャッシュ削除で
           オフラインで開ける旧版まで失う。install を失敗させて旧版を保持する。
           中途半端な新キャッシュは掃除する（同名の既存キャッシュは消さない）。 */
        if (!indexOk) {
          var cleanup = cacheExisted ? Promise.resolve() : caches.delete(CACHE_NAME);
          return cleanup.then(function () { throw new Error("index.html precache failed"); });
        }
        return self.skipWaiting();
      });
    });
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.match("./index.html");
    }).then(function (indexCached) {
      if (!indexCached) return undefined; /* 新版が不完全なら旧キャッシュを消さない */
      return caches.keys().then(function (keys) {
        var oldKeys = keys.filter(function (key) {
          return key !== CACHE_NAME && /^sls-pwa-v\d+$/.test(key);
        });
        /* 旧キャッシュに残っているフォントを固定キャッシュへ移してから消す
           （フォント分離前の版からの更新でも失わない） */
        return caches.open(FONT_CACHE).then(function (fontCache) {
          return Promise.all(oldKeys.map(function (key) {
            return caches.open(key).then(function (oldCache) {
              return oldCache.keys().then(function (reqs) {
                return Promise.all(reqs.map(function (req) {
                  var u;
                  try { u = new URL(req.url); } catch (e) { return undefined; }
                  if (!isFontUrl(u)) return undefined;
                  return oldCache.match(req).then(function (res) {
                    return res ? fontCache.put(req, res) : undefined;
                  }).catch(function () { return undefined; });
                }));
              });
            }).catch(function () { return undefined; });
          }));
        }).then(function () {
          return Promise.all(oldKeys.map(function (key) {
            /* 自ゲームの旧版キャッシュだけ消す（同一オリジンの無関係なキャッシュは残す） */
            return caches.delete(key);
          }));
        });
      });
    }).then(function () {
      return self.clients.claim();
    })
  );
});

/* 同一オリジンURLを正規キャッシュキーへ寄せる。
   スコープ直下 / index.html / クエリ付きだけを ./index.html として扱い、
   未知のパスはそのまま（クエリ・ハッシュ除去のみ）にする。 */
function scopePath() {
  try { return new URL(self.registration.scope).pathname; } catch (e) { return "/"; }
}
function isAppPath(path) {
  var sp = scopePath();
  return path === sp || path === sp + "index.html";
}
/* 扱うのは既知の資産だけ。未知の同一オリジンパスは素通しし、
   クエリを落としてキャッシュに固定したりしない */
var KNOWN_PATHS = {
  "": true, "index.html": true, "share.html": true, "ogp.png": true,
  "manifest.webmanifest": true, "icon-192.png": true,
  "icon-512.png": true, "icon-maskable-512.png": true
};
function isKnownPath(path) {
  var sp = scopePath();
  if (path.indexOf(sp) !== 0) return false;
  return !!KNOWN_PATHS[path.slice(sp.length)];
}
function canonicalKey(url) {
  if (isAppPath(url.pathname)) {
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
  if (sameOrigin && !isKnownPath(url.pathname)) return; /* 未知パスはキャッシュ対象にしない */

  var key = sameOrigin ? canonicalKey(url) : url.href;
  var isHtml = sameOrigin && /\.html$/.test(new URL(key).pathname);

  function fetchAndCache() {
    /* HTML再検証は正規キーで新規リクエストする。元の navigate リクエストに
       cache オプションを付けると TypeError になり得るため書き換えない(野球版方式) */
    var networkReq = isHtml ? new Request(key, { cache: "no-cache" }) : req;
    var opts;
    if (!isHtml && isFontUrl(url)) opts = { mode: "cors", credentials: "omit" }; /* opaque化を避ける */
    return fetch(networkReq, opts).then(function (res) {
      if (res && res.ok) { /* opaque・エラー応答はキャッシュしない */
        var copy = res.clone();
        return caches.open(isFontUrl(url) ? FONT_CACHE : CACHE_NAME).then(function (cache) {
          return cache.put(key, copy);
        }).then(function () { return res; }, function () { return res; });
      }
      return res;
    });
  }

  event.respondWith(
    /* 無関係なキャッシュ（同一オリジンの別アプリ等）を返さないよう自キャッシュ限定。
       caches.open/match が reject してもネットワークへフォールバックする(野球版方式) */
    caches.open(isFontUrl(url) ? FONT_CACHE : CACHE_NAME).then(function (cache) { return cache.match(key); }).then(function (cached) {
      if (cached) {
        if (isHtml) {
          /* HTMLだけ裏側で再検証する。respondWith解決後も打ち切られないよう延命 */
          event.waitUntil(fetchAndCache().then(function () {}, function () {}));
        }
        return cached;
      }
      return fetchAndCache();
    }).catch(function () {
      return fetchAndCache();
    }).catch(function () {
      /* オフラインで未キャッシュ: アプリ本体へのナビゲーションだけ本体へ寄せる */
      if (req.mode === "navigate" && sameOrigin && isAppPath(url.pathname)) {
        return caches.open(CACHE_NAME).then(function (cache) {
          return cache.match(new URL("./index.html", self.registration.scope).href);
        }).then(function (cached) {
          return cached || Response.error();
        }).catch(function () { return Response.error(); });
      }
      return Response.error();
    })
  );
});
