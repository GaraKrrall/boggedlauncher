export function openModalSimple(innerHtml, maxWidth = 500) {
  const w = Math.max(200, Math.min(1400, Math.round(Number(maxWidth) || 500)));
  const root = document.getElementById("modal-root");
  root.classList.remove("hidden");
  root.innerHTML = `<div class="modal-simple" style="width:${w}px;">${innerHtml}</div>`;
  root.querySelector("#modal-close-btn")?.addEventListener("click", closeModal);
  root.querySelector("#modal-cancel-btn")?.addEventListener("click", closeModal);
}

export function closeModal() {
  if (window.__ciRotatorTimer) {
    clearInterval(window.__ciRotatorTimer);
    window.__ciRotatorTimer = null;
  }
  const root = document.getElementById("modal-root");
  root.classList.add("hidden");
  root.innerHTML = "";
}
