const KV_KEY = "gunungkidul:cameras";

const ALLOWED_ORIGINS = [
  "https://cctv.zone.id",
  "https://cctv.freedev.app",
  "https://xxgbrl.github.io",
  "https://cctvjogja.pages.dev",
  "https://cctvjogja.netlify.app",
];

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

export default {
  async fetch(request, env) {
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
      return Response.json({ error: "Not found" }, { status: 404, headers: cors });
    }

    if (!env.CCTV_GUNUNGKIDUL) {
      console.error("File not found");
      return Response.json(
        { error: "Data unavailable" },
        { status: 503, headers: cors }
      );
    }

    try {
      const stored = await env.CCTV_GUNUNGKIDUL.get(KV_KEY, {
        type: "json",
        cacheTtl: 60,
      });

      if (!stored || !Array.isArray(stored.cameras)) {
        console.error("File not found");
        return Response.json(
          { error: "Data unavailable" },
          { status: 503, headers: cors }
        );
      }

      return Response.json(stored.cameras, {
        headers: { ...cors, "Cache-Control": "public, max-age=300" },
      });
    } catch (error) {
      console.error("Read failed:", error?.name, error?.message);
      return Response.json(
        { error: "Data unavailable" },
        { status: 503, headers: cors }
      );
    }
  },
};
