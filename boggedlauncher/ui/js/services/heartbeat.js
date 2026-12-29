import { appState } from "../core/state.js";

const PING_URL = "https://launcher.garakrral.com/ping";
const INTERVAL_MS = 45000;

let started = false;
let sessionId = null;

function getSessionId() {
  if (sessionId) return sessionId;
  try {
    sessionId = crypto.randomUUID();
  } catch {
    sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
  return sessionId;
}

function sendPing() {
  const payload = JSON.stringify({
    id: getSessionId(),
    v: appState.system?.appVersion || "26.1.2"
  });
  fetch(PING_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true
  }).catch(() => {});
}

export function startHeartbeat() {
  if (started) return;
  started = true;
  sendPing();
  setInterval(sendPing, INTERVAL_MS);
}
