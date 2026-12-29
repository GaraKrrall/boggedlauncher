const TTL_SECONDS = 90;
const MAX_BODY_BYTES = 256;
const MAX_MEMORY_SESSIONS = 10_000;
const MAX_KV_PAGES = 50;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const memorySessions = new Map();

const BASE_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "X-Content-Type-Options": "nosniff"
};

function json(data, status = 200, cacheControl = "no-store") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      ...BASE_HEADERS
    }
  });
}

function pruneMemory(now) {
  for (const [id, exp] of memorySessions) {
    if (exp <= now) memorySessions.delete(id);
  }
}

async function readBoundedText(request, maxBytes) {
  const cl = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(cl) && cl > maxBytes) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function countOnline(env) {
  if (env.ONLINE) {
    let count = 0;
    let cursor;
    let pages = 0;
    do {
      const list = await env.ONLINE.list({ prefix: "s:", cursor });
      count += list.keys.length;
      cursor = list.list_complete ? undefined : list.cursor;
      pages++;
    } while (cursor && pages < MAX_KV_PAGES);
    return count;
  }
  pruneMemory(Date.now());
  return memorySessions.size;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: BASE_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/ping") {
      if (request.method !== "POST") {
        return json({ ok: false, error: "Method not allowed" }, 405);
      }

      const raw = await readBoundedText(request, MAX_BODY_BYTES);
      if (raw === null) {
        return json({ ok: false, error: "Payload too large" }, 413);
      }

      let id = "";
      try {
        const body = JSON.parse(raw);
        if (typeof body?.id === "string") id = body.id.trim();
      } catch {
        return json({ ok: false, error: "Invalid JSON" }, 400);
      }

      if (!SESSION_ID_RE.test(id)) {
        return json({ ok: false, error: "Invalid session ID" }, 400);
      }

      if (env.ONLINE) {
        await env.ONLINE.put(`s:${id}`, "1", { expirationTtl: TTL_SECONDS });
      } else {
        const now = Date.now();
        pruneMemory(now);
        if (!memorySessions.has(id) && memorySessions.size >= MAX_MEMORY_SESSIONS) {
          const oldestKey = memorySessions.keys().next().value;
          if (oldestKey !== undefined) memorySessions.delete(oldestKey);
        }
        memorySessions.set(id, now + TTL_SECONDS * 1000);
      }

      return json({ ok: true });
    }

    if (path === "/" || path === "/online" || path === "/stats") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }
      const online = await countOnline(env);
      return json({ online }, 200, "public, max-age=15");
    }

    return json({ error: "Not found" }, 404);
  }
};
