"use strict";

const DistancePanel = (() => {
  const fields = {
    left:  { label: "Слева",  axis: "x", sign: 1 },
    right: { label: "Справа", axis: "x", sign: -1 },
    top:   { label: "Сверху", axis: "y", sign: 1 },
    bottom: { label: "Снизу", axis: "y", sign: -1 },
    refX:  { label: "По X",   axis: "x", sign: 1 },
    refY:  { label: "По Y",   axis: "y", sign: 1 },
  };
  const epsilon = 1e-8;
  const digits = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3, useGrouping: false });
  const format = (value) => digits.format(Math.abs(value) < 0.0005 ? 0 : value);

  function selectionBox(objects, boxOf) {
    if (!objects.length) return null;
    const union = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const object of objects) {
      const box = boxOf(object);
      if (!box || ![box.left, box.top, box.right, box.bottom].every(Number.isFinite)) return null;
      union.left = Math.min(union.left, box.left);
      union.top = Math.min(union.top, box.top);
      union.right = Math.max(union.right, box.right);
      union.bottom = Math.max(union.bottom, box.bottom);
    }
    return union;
  }

  function distances(box, board, reference) {
    const values = { left: box.left, right: board.width - box.right, top: box.top, bottom: board.height - box.bottom };
    if (reference) {
      values.refX = box.left - reference.left;
      values.refY = box.top - reference.top;
    }
    return values;
  }

  function movement(values, edits) {
    const constraints = { x: [], y: [] };
    for (const [name, raw] of edits) {
      const { label, axis, sign } = fields[name];
      const signed = name === "refX" || name === "refY";
      const normalized = raw.trim().replace(",", ".");
      const value = Number(normalized);
      if (!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized) || !Number.isFinite(value)) {
        return { error: `Введите число в поле «${label}».`, invalid: [name] };
      }
      if (!signed && value < 0) {
        return { error: `В поле «${label}» укажите расстояние от нуля.`, invalid: [name] };
      }
      const delta = (value - values[name]) * sign;
      const decimals = normalized.split(".")[1]?.length || 0;
      const tolerance = 0.5 * 10 ** -Math.max(3, decimals);
      constraints[axis].push({ name, delta, low: delta - tolerance, high: delta + tolerance });
    }
    const result = {};
    for (const [axis, min, max] of [["x", -values.left, values.right], ["y", -values.top, values.bottom]]) {
      const axisEdits = constraints[axis];
      let delta = axisEdits[0]?.delta ?? 0;
      if (axisEdits.length > 1) {
        // Rounded, opposing readings can describe the same underlying position.
        const lower = axisEdits.reduce((a, b) => a.low > b.low ? a : b);
        const upper = axisEdits.reduce((a, b) => a.high < b.high ? a : b);
        if (lower.low > upper.high + epsilon) {
          return { error: `«${fields[lower.name].label}» и «${fields[upper.name].label}» задают разные положения. Исправьте одно из значений.`, invalid: [lower.name, upper.name] };
        }
        const middle = (lower.low + upper.high) / 2;
        delta = Math.max(min, Math.min(max, middle));
        if (delta < lower.low - epsilon || delta > upper.high + epsilon) delta = middle;
      }
      if (delta < min - epsilon || delta > max + epsilon) {
        return { error: "При таком смещении часть выделения окажется за краем поля.", invalid: [...edits.keys()] };
      }
      result["d" + axis] = delta;
    }
    return result;
  }

  function create(root, onMove) {
    const fieldHtml = (name) => `<label class="distance-field">${fields[name].label}
      <input data-distance="${name}" type="text" inputmode="${name.startsWith("ref") ? "text" : "decimal"}" autocomplete="off" spellcheck="false">
    </label>`;
    root.innerHTML = `<div class="distance-heading"><h2>Расстояния</h2><span class="distance-ruler" hidden></span></div>
      <form class="distance-form" novalidate hidden>
        <fieldset class="distance-edges"><legend>До краёв поля, ″</legend>
          <div class="distance-fields">${["left", "right", "top", "bottom"].map(fieldHtml).join("")}</div>
        </fieldset>
        <label class="distance-target">Ориентир<select></select></label>
        <fieldset class="distance-offsets" hidden><legend>Смещение от ориентира, ″</legend>
          <div class="distance-fields">${["refX", "refY"].map(fieldHtml).join("")}</div>
          <small>Между левыми верхними углами. Плюс — вправо и вниз.</small>
        </fieldset>
        <button class="kt-control kt-control--primary distance-save" type="submit" disabled>Сохранить</button>
      </form>
      <p class="distance-status" role="status" hidden></p>`;

    const form = root.querySelector("form"), ruler = root.querySelector(".distance-ruler");
    const select = form.querySelector("select"), targets = select.parentElement;
    const offsets = form.querySelector(".distance-offsets"), save = form.querySelector("button");
    const status = root.querySelector(".distance-status");
    const inputs = new Map([...form.querySelectorAll("[data-distance]")].map(el => [el.dataset.distance, el]));
    const edits = new Map();
    let context = null, selectionKey = "", optionsKey = "", hasRuler = false, values = {};
    let waitingForSize = false;

    function message(text = "", invalid = [], pendingSize = false) {
      waitingForSize = pendingSize;
      for (const [name, el] of inputs) {
        if (invalid.includes(name)) el.setAttribute("aria-invalid", "true");
        else el.removeAttribute("aria-invalid");
      }
      status.textContent = text;
      status.hidden = !text;
    }

    function fill() {
      const { box, board, others, boxOf } = context;
      const reference = select.value && others.find(object => String(object.id) === select.value);
      const refBox = reference ? selectionBox([reference], boxOf) : null;
      offsets.hidden = !refBox;
      if (!refBox) {
        edits.delete("refX");
        edits.delete("refY");
      }
      values = distances(box, board, refBox);
      for (const [name, value] of Object.entries(values)) {
        const el = inputs.get(name);
        if (!edits.has(name) && el.value !== format(value)) el.value = format(value);
      }
      save.disabled = !edits.size;
      if (reference && !refBox) message("Размеры ориентира пока недоступны.", [], true);
      else if (waitingForSize) message();
    }

    form.addEventListener("input", (event) => {
      const name = event.target.dataset.distance;
      if (!name || !context?.box) return;
      message();
      if (event.target.value === format(values[name])) edits.delete(name);
      else edits.set(name, event.target.value);
      save.disabled = !edits.size;
    });
    select.addEventListener("change", () => {
      edits.delete("refX");
      edits.delete("refY");
      message();
      fill();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!context?.box || !edits.size) return;
      const result = movement(values, edits);
      if (result.error) {
        message(result.error, result.invalid);
        inputs.get(result.invalid[0]).focus();
        return;
      }
      if (onMove(result.dx, result.dy) === false) {
        message("Положение не изменилось. Завершите действие на поле и повторите сохранение.");
        return;
      }
      edits.clear();
      // A synchronous onMove may already have redrawn the application.
      if (context?.box) {
        context.box = selectionBox(context.objects, context.boxOf);
        if (context.box) fill();
      }
      message("Положение сохранено.");
    });

    function update(objects, board, boxOf, others = [], titleOf = (object) => String(object.id)) {
      const ids = new Set(objects.map(object => object.id));
      const key = JSON.stringify([board?.id, board?.width, board?.height, [...ids].sort()]);
      if (key !== selectionKey) {
        edits.clear();
        select.value = "";
        message();
        selectionKey = key;
      }
      const box = selectionBox(objects, boxOf);
      context = { objects, board, boxOf, others, box };
      root.hidden = !objects.length && !hasRuler;
      form.hidden = !box;
      if (!box) {
        message(objects.length ? "Размеры выделения пока недоступны." : "", [], Boolean(objects.length));
        return;
      }
      const options = others.flatMap((object, index) => ids.has(object.id) ? [] : [[String(object.id), `${index + 1} · ${titleOf(object)}`]]);
      const nextOptionsKey = JSON.stringify(options);
      if (optionsKey !== nextOptionsKey) {
        const previous = select.value;
        const option = (value, text) => {
          const node = root.ownerDocument.createElement("option");
          node.value = value;
          node.textContent = text;
          return node;
        };
        select.replaceChildren(option("", "Без ориентира"), ...options.map(([id, text]) => option(id, text)));
        select.value = options.some(([id]) => id === previous) ? previous : "";
        optionsKey = nextOptionsKey;
      }
      targets.hidden = !options.length;
      fill();
    }

    function setRuler(length) {
      hasRuler = Number.isFinite(length) && length >= 0;
      ruler.hidden = !hasRuler;
      if (hasRuler) ruler.textContent = `Линейка · ${format(length)}″`;
      root.hidden = !context?.objects.length && !hasRuler;
    }

    root.hidden = true;
    return { update, setRuler };
  }

  // Geometry is tested independently of the browser's form controls.
  if (typeof module !== "undefined" && module.exports) module.exports = { selectionBox, distances, movement };
  return { create };
})();
