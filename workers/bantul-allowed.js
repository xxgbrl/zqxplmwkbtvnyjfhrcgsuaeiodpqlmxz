const SOURCE = "https://bantulkab.go.id/cctv/peta.html";
const STREAM_BASE = "https://stream.bantulkab.go.id/memfs";
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

const ALLOWED_ORIGINS = new Set([
  "https://cctv.zone.id",
  "https://xxgbrl.github.io",
  "https://cctvjogja.pages.dev",
  "https://cctvjogja.netlify.app",
  "https://cctv.freedev.app",
]);

const CACHE_TTL = 300;
const FETCH_TIMEOUT_MS = 8000;

const BLOCK_RE = new RegExp(
  String.raw`var\s+long\s*=\s*['"]?(?<lng>-?\d+(?:\.\d+)?)['"]?\s*;` +
    String.raw`[\s\S]*?var\s+lat\s*=\s*['"]?(?<lat>-?\d+(?:\.\d+)?)['"]?\s*;` +
    String.raw`[\s\S]*?var\s+tempat\s*=\s*(?<q>['"])(?<name>(?:\\.|(?!\k<q>)[^\\])*)\k<q>\s*;` +
    String.raw`[\s\S]*?var\s+frame_cctv\s*=[\s\S]*?stream\.bantulkab\.go\.id/(?:memfs/)?(?<uuid>` +
    UUID +
    String.raw`)`,
  "g"
);

function isAllowedOrigin(origin) {
  return ALLOWED_ORIGINS.has(origin);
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

function parse(html) {
  const seen = new Set();
  const cameras = [];
  for (const m of html.matchAll(BLOCK_RE)) {
    const uuid = m.groups.uuid.toLowerCase();
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    cameras.push({
      name: m.groups.name.replace(/\\(.)/g, "$1").trim(),
      lat: parseFloat(m.groups.lat),
      lng: parseFloat(m.groups.lng),
      url: `${STREAM_BASE}/${uuid}.m3u8`,
    });
  }
  return cameras;
}

function toJs(cameras) {
  const rows = cameras.map(
    (c) =>
      `  { name: ${JSON.stringify(c.name)}, lat: ${c.lat}, lng: ${c.lng}, url: ${JSON.stringify(c.url)} }`
  );
  return `const cameras = [\n${rows.join(",\n")}\n];\n`;
}

async function getCameras() {
  const res = await fetch(SOURCE, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; cctv.zone.id/1.0)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Source responded with status ${res.status}`);
  }

  const cameras = parse(await res.text());
  if (cameras.length === 0) {
    throw new Error("No cameras parsed, page structure may have changed");
  }
  return cameras;
}

function render(cameras, format, cors) {
  const headers = {
    ...cors,
    "Cache-Control": `public, max-age=${CACHE_TTL}`,
  };

  if (format === "js") {
    return new Response(toJs(cameras), {
      headers: { ...headers, "Content-Type": "text/javascript; charset=utf-8" },
    });
  }
  return Response.json(cameras, { headers });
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
    const cacheKey = new Request(`${url.origin}/__cctv_bantul`, {
      method: "GET",
    });

    let cameras;
    const cached = await cache.match(cacheKey);
    if (cached) {
      cameras = await cached.json();
    } else {
      try {
        cameras = await getCameras();
      } catch (error) {
        console.error("Upstream fetch failed:", error);
        return Response.json(
          { error: "Upstream unavailable" },
          { status: 502, headers: cors }
        );
      }
      ctx.waitUntil(
        cache.put(
          cacheKey,
          Response.json(cameras, {
            headers: { "Cache-Control": `public, max-age=${CACHE_TTL}` },
          })
        )
      );
    }

    return render(cameras, url.searchParams.get("format"), cors);
  },
};
