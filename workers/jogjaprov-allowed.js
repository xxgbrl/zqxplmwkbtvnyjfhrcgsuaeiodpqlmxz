const UPSTREAM_URL = "https://cctv.jogjaprov.go.id/api/v1/location-pins";

const ALLOWED_ORIGINS = [
  "https://cctv.zone.id",
  "https://cctv.freedev.app",
  "https://xxgbrl.github.io",
  "https://cctvjogja.pages.dev",
  "https://cctvjogja.netlify.app",
];

const CACHE_TTL = 300;
const MAX_PAGES = 10;
const FETCH_TIMEOUT_MS = 8000;

function isAllowedOrigin(origin) {
  return ALLOWED_ORIGINS.includes(origin);
}

function getCorsHeaders(origin) {
  return {
    ...(isAllowedOrigin(origin)
      ? { "Access-Control-Allow-Origin": origin }
      : {}),
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function fetchAllPins() {
  const upstreamOrigin = new URL(UPSTREAM_URL).origin;
  const items = [];
  let url = UPSTREAM_URL;

  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "Accept": "*/*",
        "User-Agent": "Mozilla/5.0 (compatible; cctv.zone.id/1.0)",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new Error(`Upstream responded with status ${res.status}`);
    }

    const json = await res.json();
    if (!Array.isArray(json.data)) {
      throw new Error("Invalid JSON:API response");
    }

    items.push(...json.data);

    const next = json.links?.next;
    if (next) {
      const nextUrl = new URL(next, url);
      url = nextUrl.origin === upstreamOrigin ? nextUrl.href : null;
    } else {
      url = null;
    }
  }

  return items;
}

function transform(items) {
  return items
    .map((item) => {
      const camera = item.attributes || {};
      return {
        name: camera.name ?? null,
        name_alias: camera.alias_name ?? null,
        lat: toNumber(camera.lat),
        lng: toNumber(camera.lng),
        group_name: camera.group_name ?? null,
        stream_url: camera.stream_url ?? null,
      };
    })
    .filter(
      (camera) =>
        camera.name &&
        camera.lat !== null &&
        camera.lng !== null &&
        camera.stream_url
    );
}

function withCors(response, cors) {
  const out = new Response(response.body, response);
  for (const [key, value] of Object.entries(cors)) {
    out.headers.set(key, value);
  }
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const cors = getCorsHeaders(origin);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(origin)) {
        return Response.json({ error: "Hey there!" }, { status: 403 });
      }
      return new Response(null, { status: 204, headers: cors });
    }

    if (!isAllowedOrigin(origin)) {
      return Response.json({ error: "Hey there!" }, { status: 403 });
    }

    if (request.method !== "GET" || (path !== "/api" && path !== "/")) {
      return Response.json(
        { error: "Not found" },
        { status: 404, headers: cors }
      );
    }

    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/__cctv_pins`, {
      method: "GET",
    });

    const cached = await cache.match(cacheKey);
    if (cached) {
      return withCors(cached, cors);
    }

    try {
      const items = await fetchAllPins();
      const result = transform(items);

      const fresh = Response.json(result, {
        headers: { "Cache-Control": `public, max-age=${CACHE_TTL}` },
      });

      ctx.waitUntil(cache.put(cacheKey, fresh.clone()));
      return withCors(fresh, cors);
    } catch (error) {
      console.error("Upstream fetch failed:", error);
      return Response.json(
        { error: "Upstream unavailable" },
        { status: 502, headers: cors }
      );
    }
  },
};
