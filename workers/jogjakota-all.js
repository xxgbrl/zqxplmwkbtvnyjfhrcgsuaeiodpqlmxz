const API_URL = "https://cctv.jogjakota.go.id/home/getdata";
const REFERER = "https://cctv.jogjakota.go.id/home";

const CACHE_TTL = 300;
const FETCH_TIMEOUT_MS = 8000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

const encodeLink = (s) => encodeURI(s).replace(/%25([0-9A-Fa-f]{2})/g, "%$1");

async function getCameras() {
  const res = await fetch(API_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Referer": REFERER,
      "X-Requested-With": "XMLHttpRequest",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Upstream responded with status ${res.status}`);
  }

  const data = await res.json();
  if (!Array.isArray(data)) {
    throw new Error("Unexpected upstream response shape");
  }

  const seen = new Set();
  const cameras = [];
  for (const item of data) {
    const raw = ((item && item.cctv_link) || "").trim();
    if (!raw) continue;

    const link = encodeLink(raw);
    if (seen.has(link)) continue;
    seen.add(link);

    cameras.push({
      name: (item.cctv_title || "").trim(),
      lat: num(item.cctv_latitude),
      lng: num(item.cctv_longitude),
      link,
    });
  }
  return cameras;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method !== "GET" || (path !== "/api" && path !== "/")) {
      return Response.json(
        { error: "Not found" },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/__cctv_jogjakota`, {
      method: "GET",
    });

    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      const cameras = await getCameras();

      const response = Response.json(cameras, {
        headers: {
          ...CORS_HEADERS,
          "Cache-Control": `public, max-age=${CACHE_TTL}`,
        },
      });

      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    } catch (error) {
      console.error("Upstream fetch failed:", error);
      return Response.json(
        { error: "Upstream unavailable" },
        { status: 502, headers: CORS_HEADERS }
      );
    }
  },
};
