// Cloudflare Pages Function: blocks direct access to raw /pdfs/* URLs and redirects visitors to the UI.
// Place at: functions/pdfs/[[path]].js
// Only same-origin non-navigation fetches from the site's PDF reader and download buttons (sending
// X-Requested-By: icse-ui) receive the raw PDF bytes.

let cachedMap = null;
let cachedAt = 0;
const MAP_TTL_MS = 60_000;

async function getFileToIdMap(context, origin) {
  const now = Date.now();
  if (cachedMap && now - cachedAt < MAP_TTL_MS) return cachedMap;
  try {
    const res = await context.env.ASSETS.fetch(new Request(new URL('/data/resources.json', origin)));
    if (!res.ok) return cachedMap || new Map();
    const data = await res.json();
    const map = new Map();
    for (const r of data.resources || []) {
      if (r && r.file && r.id && !r.draft) map.set(r.file, r.id);
    }
    cachedMap = map;
    cachedAt = now;
    return map;
  } catch {
    return cachedMap || new Map();
  }
}

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);

  // Safety guard: never intercept non-/pdfs/ routes (prevents redirect loops even if placed at functions/[[path]].js)
  if (!url.pathname.startsWith('/pdfs/')) {
    return context.next();
  }

  const reqBy = request.headers.get('X-Requested-By');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  const fetchMode = request.headers.get('Sec-Fetch-Mode');
  const fetchDest = request.headers.get('Sec-Fetch-Dest');

  const isAllowed =
    reqBy === 'icse-ui' &&
    fetchMode !== 'navigate' &&
    fetchDest !== 'document' &&
    (!fetchSite || fetchSite === 'same-origin');

  if (isAllowed) {
    const assetRes = await context.env.ASSETS.fetch(request);
    const out = new Response(assetRes.body, assetRes);
    out.headers.set('Vary', 'X-Requested-By, Sec-Fetch-Mode, Sec-Fetch-Dest');
    out.headers.set('Cache-Control', 'private, no-cache');
    out.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return out;
  }

  let pathname = url.pathname;
  try { pathname = decodeURIComponent(pathname); } catch { /* keep raw */ }

  const map = await getFileToIdMap(context, url.origin);
  const id = map.get(pathname);
  const target = id ? `${url.origin}/?file=${encodeURIComponent(id)}` : `${url.origin}/`;

  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      'Cache-Control': 'no-store',
      Vary: 'X-Requested-By, Sec-Fetch-Mode, Sec-Fetch-Dest'
    }
  });
}