const TTL_SECONDS = 90;
const memorySessions = new Map();

const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
};

function json(data, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...CORS_HEADERS
        }
    });
}

function pruneMemory(now) {
    for (const [id, exp] of memorySessions) {
        if (exp <= now) memorySessions.delete(id);
    }
}

async function countOnline(env) {
    if (env.ONLINE) {
        let count = 0;
        let cursor;
        do {
            const list = await env.ONLINE.list({ prefix: "s:", cursor });
            count += list.keys.length;
            cursor = list.list_complete ? undefined : list.cursor;
        } while (cursor);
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
            let id = url.searchParams.get("id");
            if (!id && request.method === "POST") {
                try {
                    const body = await request.json();
                    if (typeof body?.id === "string") id = body.id;
                } catch { }
            }

            if (!id || id.length > 64) {
                return json({ ok: false }, 400);
            }

            const cleanId = id.replace(/[^a-zA-Z0-9_-]/g, "");
            if (!cleanId) return json({ ok: false }, 400);

            if (env.ONLINE) {
                await env.ONLINE.put(`s:${cleanId}`, "1", { expirationTtl: TTL_SECONDS });
            } else {
                const now = Date.now();
                pruneMemory(now);
                memorySessions.set(cleanId, now + TTL_SECONDS * 1000);
            }

            return json({ ok: true });
        }

        if (path === "/" || path === "/online" || path === "/stats") {
            const online = await countOnline(env);
            return json({ online });
        }

        return json({ error: "Not found" }, 404);
    }
};