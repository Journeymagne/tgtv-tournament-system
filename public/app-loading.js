// Run inside the replaceable app root, before the browser parses the public
// summary. Without this script the original heading and links stay visible.
(() => {
  const script = document.currentScript;
  const archive = script.parentElement.id === "archive";
  const ru = document.documentElement.lang === "ru";
  const frame = document.createElement("div");
  frame.className = "app-skeleton";
  frame.setAttribute("role", "status");
  frame.setAttribute("aria-label", ru ? "Загрузка…" : "Loading…");
  frame.setAttribute("data-ui-skip", "");
  const row = '<div class="sk-row"><i></i><div><i></i><i></i></div><i></i></div>';
  frame.innerHTML = `
    ${archive ? "" : '<div class="sk-sidebar" aria-hidden="true">' + "<i></i>".repeat(10) + "</div>"}
    <div class="sk-content" aria-hidden="true">
      <div class="sk-tabs"><i></i><i></i><i></i><i></i></div>
      <div class="sk-panel">
        <i class="sk-title"></i><i class="sk-caption"></i>
        ${row.repeat(4)}
      </div>
    </div>`;
  script.before(frame);

  // A failed bundle must not strand the visitor behind a loading screen.
  function recover() {
    if (!frame.isConnected) return;
    if (frame.parentElement.querySelector("main")) frame.remove();
    else {
      const link = document.createElement("a");
      link.href = location.href;
      link.textContent = ru ? "Загрузить повторно" : "Retry";
      frame.replaceWith(link);
    }
  }
  function onError(event) {
    const source = event.target instanceof HTMLScriptElement ? event.target.src : event.filename;
    if (source && new URL(source, location.href).pathname === (archive ? "/history/history.js" : "/app.js")) recover();
  }
  window.addEventListener("error", onError, true);
  document.addEventListener("DOMContentLoaded", () => {
    window.removeEventListener("error", onError, true);
  }, { once: true });
})();
