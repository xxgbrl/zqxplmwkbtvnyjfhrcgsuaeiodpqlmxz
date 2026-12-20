const API_URL = 'https://24jam.slemankab.go.id/api-list-cctv-all.php';
const BASE_STREAM = 'https://ant.slemankab.go.id/CCTVLUARPEMDA/streams/';

const ALLOWED_ORIGINS = new Set([
  'https://cctv.zone.id',
  'https://xxgbrl.github.io',
  'https://cctvjogja.pages.dev',
  'https://cctvjogja.netlify.app',
  'https://cctv.freedev.app',
]);

const CACHE_TTL = 300;
const FETCH_TIMEOUT_MS = 8000;

const UPSTREAM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://24jam.slemankab.go.id/',
  'Accept': 'application/json, text/plain, */*',
};

function isAllowedOrigin(origin) {
  return ALLOWED_ORIGINS.has(origin);
}

function getCorsHeaders(origin) {
  return {
    ...(isAllowedOrigin(origin)
      ? { 'Access-Control-Allow-Origin': origin }
      : {}),
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function parseCoord(value) {
  const n = parseFloat(String(value ?? '').trim());
  return Number.isFinite(n) ? n : null;
}

async function getCameras() {
  const res = await fetch(API_URL, {
    headers: UPSTREAM_HEADERS,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!res.ok) throw new Error(`Upstream responded with status ${res.status}`);

  const data = await res.json();
  if (!data.success || !Array.isArray(data.result)) {
    throw new Error('Unexpected upstream response shape');
  }

  const seen = new Set();
  const cameras = [];
  for (const cctv of data.result) {
    const match = (cctv.cctv_url_wss || '').match(/name=(\w+)/);
    if (!match) continue;

    const url = `${BASE_STREAM}${match[1]}.m3u8`;
    if (seen.has(url)) continue;
    seen.add(url);

    cameras.push({
      name: String(cctv.cctv_name || 'Unknown').trim(),
      url,
      lat: parseCoord(cctv.cctv_lat),
      lon: parseCoord(cctv.cctv_lon),
    });
  }
  return cameras;
}

function render(cameras, cors) {
  return Response.json(
    { success: true, total: cameras.length, result: cameras },
    {
      headers: {
        ...cors,
        'Cache-Control': `public, max-age=${CACHE_TTL}`,
      },
    }
  );
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const cors = getCorsHeaders(origin);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      if (!isAllowedOrigin(origin)) {
        return Response.json({ error: 'Hey there!' }, { status: 403 });
      }
      return new Response(null, { status: 204, headers: cors });
    }

    if (!isAllowedOrigin(origin)) {
      return Response.json({ error: 'Hey there!' }, { status: 403 });
    }

    if (request.method !== 'GET' || (path !== '/api' && path !== '/')) {
      return Response.json({ error: 'Not found' }, { status: 404, headers: cors });
    }

    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/__cctv_sleman`, {
      method: 'GET',
    });

    const cached = await cache.match(cacheKey);
    if (cached) {
      return render(await cached.json(), cors);
    }

    try {
      const cameras = await getCameras();
      ctx.waitUntil(
        cache.put(
          cacheKey,
          Response.json(cameras, {
            headers: { 'Cache-Control': `public, max-age=${CACHE_TTL}` },
          })
        )
      );
      return render(cameras, cors);
    } catch (error) {
      console.error('Upstream fetch failed:', error);
      return Response.json(
        { success: false, error: 'Upstream unavailable' },
        { status: 502, headers: cors }
      );
    }
  },
};
