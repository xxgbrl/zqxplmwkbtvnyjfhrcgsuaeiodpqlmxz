const API_URL = 'https://24jam.slemankab.go.id/api-list-cctv-all.php';
const BASE_STREAM = 'https://ant.slemankab.go.id/CCTVLUARPEMDA/streams/';

const CACHE_TTL = 300;
const FETCH_TIMEOUT_MS = 8000;

const UPSTREAM_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://24jam.slemankab.go.id/',
  'Accept': 'application/json, text/plain, */*',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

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

function render(cameras) {
  return Response.json(
    { success: true, total: cameras.length, result: cameras },
    {
      headers: {
        ...CORS_HEADERS,
        'Cache-Control': `public, max-age=${CACHE_TTL}`,
      },
    }
  );
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method !== 'GET' || (path !== '/api' && path !== '/')) {
      return Response.json(
        { error: 'Not found' },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/__cctv_sleman`, {
      method: 'GET',
    });

    const cached = await cache.match(cacheKey);
    if (cached) {
      return render(await cached.json());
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
      return render(cameras);
    } catch (error) {
      console.error('Upstream fetch failed:', error);
      return Response.json(
        { success: false, error: 'Upstream unavailable' },
        { status: 502, headers: CORS_HEADERS }
      );
    }
  },
};
