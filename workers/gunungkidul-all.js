const UPSTREAM_URL = "https://api.gunungkidulkab.go.id/stream/1/cctv/";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

const KV_KEY = "gunungkidul:cameras";
const KV_EXPIRE_SECONDS = 86400;
const FRESH_MS = 5 * 60 * 1000;
const LIVE_TIMEOUT_MS = 8000;
const BACKGROUND_TIMEOUT_MS = 25000;
const MAX_PAGES = 10;

function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function extractItems(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json?.results)) return json.results;
  if (Array.isArray(json?.items)) return json.items;
  return null;
}

function extractNext(json) {
  if (!json || Array.isArray(json)) return null;
  const next = json.next ?? json.links?.next;
  return typeof next === "string" && next ? next : null;
}

async function fetchAllCameras(timeoutMs) {
  const upstreamOrigin = new URL(UPSTREAM_URL).origin;
  const items = [];
  let url = UPSTREAM_URL;

  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Upstream responded with status ${res.status}`);
    }

    const json = await res.json();
    const pageItems = extractItems(json);
    if (!pageItems) {
      throw new Error("Unexpected upstream response shape");
    }

    items.push(...pageItems);

    const next = extractNext(json);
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
      const camera = item?.attributes ?? item ?? {};
      return {
        name: camera.name ?? null,
        lat: toNumber(camera.latitude),
        lng: toNumber(camera.longitude),
        url: camera.hls_url ?? null,
      };
    })
    .filter(
      (camera) =>
        camera.name &&
        camera.lat !== null &&
        camera.lng !== null &&
        camera.url
    );
}

function formatWib(ms) {
  const text = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(ms);
  return `${text} WIB`;
}

const hasKV = (env) => Boolean(env && env.CCTV_GUNUNGKIDUL);

const pushOnly = (env) => Boolean(env && env.PUSH_ONLY === "1");

async function readStored(env) {
  if (!hasKV(env)) return null;
  try {
    const stored = await env.CCTV_GUNUNGKIDUL.get(KV_KEY, { type: "json", cacheTtl: 60 });
    return stored && Array.isArray(stored.cameras) ? stored : null;
  } catch (error) {
    console.error("KV read failed:", error?.name, error?.message);
    return null;
  }
}

async function refresh(env, timeoutMs) {
  const cameras = transform(await fetchAllCameras(timeoutMs));
  if (cameras.length === 0) {
    throw new Error("Upstream returned no usable cameras");
  }
  if (hasKV(env)) {
    const updatedAt = Date.now();
    await env.CCTV_GUNUNGKIDUL.put(
      KV_KEY,
      JSON.stringify({ updatedAt, updatedAtText: formatWib(updatedAt), cameras }),
      { expirationTtl: KV_EXPIRE_SECONDS }
    );
  }
  return cameras;
}

async function refreshWithRetry(env) {
  try {
    return await refresh(env, BACKGROUND_TIMEOUT_MS);
  } catch (error) {
    console.error("Refresh failed, retrying:", error?.name, error?.message);
    return await refresh(env, BACKGROUND_TIMEOUT_MS);
  }
}

const REFRESH_COOLDOWN_MS = 60 * 1000;
let lastRefreshAttempt = 0;

function refreshInBackground(env, ctx) {
  const now = Date.now();
  if (now - lastRefreshAttempt < REFRESH_COOLDOWN_MS) return;
  lastRefreshAttempt = now;
  ctx.waitUntil(
    refreshWithRetry(env).catch((error) =>
      console.error("Background refresh failed:", error?.name, error?.message)
    )
  );
}

function json(cameras, cors) {
  return Response.json(cameras, {
    headers: { ...cors, "Cache-Control": "public, max-age=300" },
  });
}

async function handle(request, env, ctx, cors) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method !== "GET" || (path !== "/api" && path !== "/")) {
    return Response.json({ error: "Not found" }, { status: 404, headers: cors });
  }

  if (!hasKV(env)) {
    console.warn("Binding CCTV_GUNUNGKIDUL tidak ditemukan: data tidak bisa disimpan di KV");
  }

  const stored = await readStored(env);
  if (stored) {
    if (!pushOnly(env) && Date.now() - stored.updatedAt > FRESH_MS) {
      refreshInBackground(env, ctx);
    }
    return json(stored.cameras, cors);
  }

  if (pushOnly(env)) {
    console.error("KV kosong: belum diisi oleh push-kv.mjs");
    return Response.json(
      { error: "Data unavailable" },
      { status: 503, headers: cors }
    );
  }

  try {
    const cameras = await refresh(env, LIVE_TIMEOUT_MS);
    return json(cameras, cors);
  } catch (error) {
    console.error("Upstream fetch failed:", error?.name, error?.message);
    refreshInBackground(env, ctx);
    return Response.json(
      { error: "Upstream unavailable" },
      { status: 502, headers: cors }
    );
  }
}

const scheduled = (event, env, ctx) => {
  if (pushOnly(env)) return;
  if (!hasKV(env)) {
    console.error("Binding CCTV_GUNUNGKIDUL tidak ditemukan: cron tidak punya tempat menyimpan data");
  }
  ctx.waitUntil(
    refreshWithRetry(env).catch((error) =>
      console.error("Scheduled refresh failed:", error?.name, error?.message)
    )
  );
};

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    return handle(request, env, ctx, CORS_HEADERS);
  },
  scheduled,
};
