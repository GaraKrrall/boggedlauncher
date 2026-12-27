const core = () => window.__TAURI__.core;
const evt = () => window.__TAURI__.event;

export function invoke(cmd, args = {}) {
  return core().invoke(cmd, args);
}

export function listen(eventName, handler) {
  return evt().listen(eventName, handler);
}
