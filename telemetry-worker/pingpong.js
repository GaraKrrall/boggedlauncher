const TTL_SECONDS = 90;
const MAX_BODY_BYTES = 256;
const MAX_MEMORY_SESSIONS = 50000;
const PRUNE_INTERVAL_MS = 10000;
const MAX_KV_PAGES = 25;
const ONLINE_CACHE_SECONDS = 15;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

const memorySessions = new Map();
let lastPruneMs = 0;

const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
};

function json(data, status = 200, cacheControl = "no-store") {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": cacheControl,
            "X-Content-Type-Options": "nosniff",
            ...CORS_HEADERS
        }
    });
}

function pruneMemory(now, force = false) {
    if (!force && now - lastPruneMs < PRUNE_INTERVAL_MS) return;
    lastPruneMs = now;
    for (const [id, exp] of memorySessions) {
        if (exp <= now) memorySessions.delete(id);
    }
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
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, "") || "/";

        if (path === "/ping") {
            // Require POST for state-mutating heartbeats (prevents GET/<img> flooding).
            if (request.method !== "POST") {
                return json({ ok: false, error: "Method not allowed" }, 405);
            }

            const contentLength = Number(request.headers.get("content-length") || 0);
            if (contentLength > MAX_BODY_BYTES) {
                return json({ ok: false, error: "Payload too large" }, 413);
            }

            let rawText = "";
            try {
                rawText = await request.text();
            } catch {
                return json({ ok: false }, 400);
            }
            if (rawText.length > MAX_BODY_BYTES) {
                return json({ ok: false, error: "Payload too large" }, 413);
            }

            let id = null;
            try {
                const body = JSON.parse(rawText);
                if (typeof body?.id === "string") id = body.id.trim();
            } catch {
                return json({ ok: false }, 400);
            }

            if (!id || !SESSION_ID_RE.test(id)) {
                return json({ ok: false }, 400);
            }

            if (env.ONLINE) {
                await env.ONLINE.put(`s:${id}`, "1", { expirationTtl: TTL_SECONDS });
            } else {
                const now = Date.now();
                pruneMemory(now, memorySessions.size >= MAX_MEMORY_SESSIONS);
                if (!memorySessions.has(id) && memorySessions.size >= MAX_MEMORY_SESSIONS) {
                    return json({ ok: false, error: "Capacity reached" }, 429);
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
            return json({ online }, 200, `public, max-age=${ONLINE_CACHE_SECONDS}`);
        }

        return json({ error: "Not found" }, 404);
    }
};