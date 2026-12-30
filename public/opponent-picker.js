// A name field with optional hints: pick a Companion player or keep any name.
// The page sets `search`, a function that finds players by a part of the name.
//   <opponent-picker data-free="…" data-linked="…">
//     <input name="opponentName"><input type="hidden" name="opponentUserId">
//   </opponent-picker>
class OpponentPicker extends HTMLElement {
  connectedCallback() {
    if (this.input) return;
    [this.input, this.account] = this.querySelectorAll("input");
    this.initialAccount = this.account.value;
    const id = (this.input.id || this.input.name) + "-players";
    this.menu = Object.assign(document.createElement("div"), { className: "opponent-picker-menu", id, hidden: true });
    this.menu.setAttribute("role", "listbox");
    this.status = Object.assign(document.createElement("p"), { className: "opponent-picker-status", id: id + "-status" });
    this.link = Object.assign(document.createElement("a"), {
      className: "picker-link", textContent: "↗", target: "_blank", rel: "noopener", hidden: true
    });
    this.link.dataset.external = "";
    this.link.dataset.uiSkip = "";
    this.input.after(this.link, this.menu);
    this.append(this.status);
    for (const [name, value] of Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": id, "aria-describedby": this.status.id })) this.input.setAttribute(name, value);
    this.input.addEventListener("input", () => { this.account.value = ""; this.describe(); this.find(); });
    this.input.addEventListener("keydown", event => this.key(event));
    this.input.addEventListener("blur", () => this.close());
    // The field keeps the focus, so its blur does not close the list before the choice.
    this.menu.addEventListener("pointerdown", event => event.preventDefault());
    this.menu.addEventListener("click", event => {
      event.preventDefault();
      const option = event.target.closest("[role=option]");
      if (option) this.choose(option);
    });
    this.describe();
  }
  describe() {
    this.status.textContent = this.account.value ? this.dataset.linked : this.dataset.free;
    const path = this.input.value.trim() && window.KTEntityLinks?.playerPath({ userId: this.account.value });
    this.link.hidden = !path;
    if (!path) return this.link.removeAttribute("href");
    const en = document.documentElement.lang.startsWith("en");
    this.link.href = path;
    this.link.title = (en ? "Open player profile for " : "Открыть профиль игрока ") + this.input.value;
    this.link.setAttribute("aria-label", this.link.title);
  }
  find() {
    clearTimeout(this.timer);
    const query = this.input.value.trim(), serial = this.serial = (this.serial || 0) + 1;
    if (query.length < 2 || !this.search) { this.close(); return; }
    this.timer = setTimeout(async () => {
      let players;
      // The hint is optional: without an answer the typed name still works.
      try { players = await this.search(query); } catch { players = []; }
      if (serial === this.serial && this.isConnected && document.activeElement === this.input) this.show(players);
    }, 220);
  }
  show(players) {
    this.menu.replaceChildren(...players.map((player, index) => {
      const option = Object.assign(document.createElement("div"), { className: "opponent-picker-option", id: this.menu.id + "-" + index, textContent: player.name });
      option.setAttribute("role", "option"); option.setAttribute("aria-selected", "false");
      option.dataset.id = player.id;
      return option;
    }));
    this.menu.hidden = !players.length;
    this.input.setAttribute("aria-expanded", String(players.length > 0));
    this.input.removeAttribute("aria-activedescendant");
  }
  close() {
    clearTimeout(this.timer);
    this.serial = (this.serial || 0) + 1;
    this.show([]);
  }
  choose(option) {
    this.input.value = option.textContent;
    this.account.value = option.dataset.id;
    this.close(); this.describe();
    this.account.dispatchEvent(new Event("input", { bubbles: true }));
  }
  key(event) {
    if (this.menu.hidden) return;
    const options = [...this.menu.children], current = options.findIndex(option => option.getAttribute("aria-selected") === "true");
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? (current + 1) % options.length : (current <= 0 ? options.length : current) - 1;
      options.forEach((option, index) => option.setAttribute("aria-selected", String(index === next)));
      this.input.setAttribute("aria-activedescendant", options[next].id);
      options[next].scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && current >= 0) { event.preventDefault(); this.choose(options[current]); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); this.close(); }
  }
}
customElements.define("opponent-picker", OpponentPicker);
// Hidden inputs retain their latest value on reset. Restore the ID paired with the original name.
document.addEventListener("reset", event => queueMicrotask(() => {
  if (event.defaultPrevented) return;
  event.target.querySelectorAll("opponent-picker").forEach(picker => {
    picker.account.value = picker.initialAccount;
    picker.close();
    picker.describe();
  });
}));
