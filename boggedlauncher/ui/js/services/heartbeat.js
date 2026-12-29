import { appState } from "../core/state.js";

const PING_URL = "https://launcher.garakrral.com/ping";
const INTERVAL_MS = 45000;

let timerId = null;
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

function isTelemetryEnabled() {
  return appState.settings?.telemetryEnabled !== false;
}

function sendPing() {
  if (!isTelemetryEnabled()) return;
  // Send only the ephemeral per-session ID (no launcher version or hardware info, per PRIVACY.md).
  const payload = JSON.stringify({
    id: getSessionId()
  });
  fetch(PING_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true
  }).catch(() => {});
}

export function stopHeartbeat() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

export function syncHeartbeat() {
  if (!isTelemetryEnabled()) {
    stopHeartbeat();
    return;
  }
  if (timerId !== null) return;
  sendPing();
  timerId = setInterval(sendPing, INTERVAL_MS);
}

export function startHeartbeat() {
  syncHeartbeat();
}
