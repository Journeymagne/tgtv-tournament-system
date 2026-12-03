"use strict";

const CursorRuler = (() => {
  const digits = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

  function create({ canvas, pointOf, board, scheduleDraw, onDistance }) {
    let hover = null, origin = null, tip = null, distance = 0, previousCursor = "";

    function end() {
      if (!origin) return;
      origin = tip = null;
      canvas.style.cursor = previousCursor;
      onDistance(null);
      scheduleDraw();
    }

    function cancel() {
      hover = null;
      end();
    }

    function boardPoint(event, clampToEdge = false) {
      const point = pointOf(event), { width, height } = board();
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      if (clampToEdge) return {
        x: Math.max(0, Math.min(width, point.x)),
        y: Math.max(0, Math.min(height, point.y)),
      };
      return point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height ? point : null;
    }

    function update(point) {
      tip = point;
      distance = Math.hypot(tip.x - origin.x, tip.y - origin.y);
      onDistance(distance);
      scheduleDraw();
    }

    function moveTip(event) {
      const point = boardPoint(event, true);
      if (point && (point.x !== tip.x || point.y !== tip.y)) update(point);
    }

    function track(event) {
      if (event.pointerType === "touch") {
        cancel();
        return;
      }
      if (event.isPrimary === false) return;
      hover = { clientX: event.clientX, clientY: event.clientY, buttons: event.buttons };
      if (!origin) return;
      // The editor handles selection and starts a drag in its pointerdown handler.
      event.stopImmediatePropagation();
      if (event.type === "pointerdown") event.preventDefault();
      moveTip(event);
    }

    for (const type of ["pointerenter", "pointermove", "pointerdown", "pointerup"])
      canvas.addEventListener(type, track, true);
    function outsideCanvas(event) {
      if (event.pointerType === "touch" || event.isPrimary === false) return;
      hover = null;
      if (origin) moveTip(event);
    }
    canvas.addEventListener("pointerleave", outsideCanvas);
    window.addEventListener("pointermove", event => {
      if (event.target !== canvas) outsideCanvas(event);
    }, true);
    window.addEventListener("pointercancel", cancel, true);

    window.addEventListener("keydown", (event) => {
      if (event.key !== "Tab" || event.isComposing || event.shiftKey || event.altKey ||
          event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      if (origin) {
        event.preventDefault();
        return;
      }
      const focus = document.activeElement;
      if (event.repeat || !hover || hover.buttons || document.hidden || document.querySelector("dialog[open]") ||
          (focus && focus !== canvas && focus !== document.body && focus !== document.documentElement) ||
          document.elementFromPoint(hover.clientX, hover.clientY) !== canvas) return;
      // A scroll or a resized board can change the point under a stationary pointer.
      origin = boardPoint(hover);
      if (!origin) return;
      event.preventDefault();
      previousCursor = canvas.style.cursor;
      canvas.style.cursor = "crosshair";
      update(origin);
    }, true);
    window.addEventListener("keyup", event => { if (event.key === "Tab") end(); }, true);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", () => { if (document.hidden) cancel(); });

    function draw(ctx) {
      if (!origin) return;
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height) * ctx.getTransform().a;
      if (!(scale > 0)) return;
      const px = 1 / scale, font = Math.max(12 * px, .32);
      const style = window.getComputedStyle(canvas);
      const accent = style.getPropertyValue("--accent").trim() || "#ff7a1a";
      const ink = style.getPropertyValue("--on-accent").trim() || "#050505";
      ctx.save();
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 4 * px;
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2 * px;
      ctx.stroke();

      // An outlined origin and a solid tip remain distinct at short distances.
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, 5 * px, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.5 * px;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 3 * px, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();

      const { width, height } = board();
      const label = digits.format(distance) + "″";
      ctx.font = "bold " + font + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const w = ctx.measureText(label).width + 10 * px, h = font + 6 * px;
      const midX = (origin.x + tip.x) / 2, midY = (origin.y + tip.y) / 2;
      const x = Math.max(w / 2 + px, Math.min(width - w / 2 - px, midX));
      const offset = h / 2 + 7 * px;
      const y = midY - offset < h / 2 + px
        ? Math.min(midY + offset, height - h / 2 - px) : midY - offset;
      ctx.fillStyle = ink;
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      ctx.fillStyle = accent;
      ctx.fillText(label, x, y);
      ctx.restore();
    }

    return { draw, active: () => Boolean(origin) };
  }

  return { create };
})();
