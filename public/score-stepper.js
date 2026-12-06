customElements.define("score-stepper", class extends HTMLElement {
  connectedCallback() {
    const input = this.querySelector("input");
    if (!input || this.querySelector("button")) return;
    const name = input.getAttribute("aria-label") || input.labels[0]?.textContent.trim() || "";
    const ru = document.documentElement.lang.startsWith("ru");
    const button = (symbol, action, step) => {
      const control = document.createElement("button");
      control.type = "button";
      control.textContent = symbol;
      control.setAttribute("aria-label", action + " · " + name);
      control.addEventListener("click", () => {
        if (input.disabled || input.readOnly) return;
        const before = input.value;
        if (!input.value) input.value = input.min;
        if (step > 0) input.stepUp();
        else input.stepDown();
        if (input.value !== before) {
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });
      return control;
    };
    const minus = button("−", ru ? "Уменьшить" : "Decrease", -1);
    const plus = button("+", ru ? "Увеличить" : "Increase", 1);
    input.before(minus);
    input.after(plus);
    const sync = () => {
      minus.disabled = input.valueAsNumber <= Number(input.min);
      plus.disabled = input.valueAsNumber >= Number(input.max);
    };
    const selectZero = () => { if (input.value === "0") input.select(); };
    input.addEventListener("focus", selectZero);
    input.addEventListener("click", selectZero);
    input.addEventListener("input", sync);
    sync();
  }
});
