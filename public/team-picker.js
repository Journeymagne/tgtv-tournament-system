// The select owns the submitted value and the available options. The text box
// is only a search field, including when option labels and IDs are different.
(() => {
  let nextId = 0;
  let catalogRequest;
  let catalogExpiresAt = 0;

  function approvedStudioTeams() {
    if (!catalogRequest || Date.now() >= catalogExpiresAt) {
      catalogExpiresAt = Infinity;
      catalogRequest = fetch("/api/tournaments/approved-kill-teams", { signal: AbortSignal.timeout(15000) })
        .then(async response => {
          if (!response.ok) throw new Error("Catalog unavailable");
          const { teams } = await response.json();
          catalogExpiresAt = Date.now() + 60000;
          return teams;
        }).catch(error => { catalogRequest = null; throw error; });
    }
    return catalogRequest;
  }
  class TeamPicker extends HTMLElement {
    connectedCallback() {
      queueMicrotask(() => {
        if (!this.isConnected) return;
        if (!this.input) this.setup();
        this.observer.observe(this.select, {
          childList: true, subtree: true, characterData: true, attributes: true,
          attributeFilter: ["disabled", "required", "selected", "label", "value"]
        });
        this.sync();
      });
    }
    disconnectedCallback() {
      this.observer?.disconnect();
    }
    setup() {
      const select = this.select = this.querySelector("select");
      const input = this.input = document.createElement("input");
      const list = this.list = document.createElement("div");
      this.link = Object.assign(document.createElement("a"), {
        className: "picker-link", textContent: "↗", target: "_blank", rel: "noopener", hidden: true
      });
      this.link.dataset.external = "";
      this.link.dataset.uiSkip = "";
      const id = "team-picker-" + ++nextId;
      input.type = "text";
      input.autocomplete = "off";
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-autocomplete", "list");
      input.setAttribute("aria-controls", id);
      input.setAttribute("aria-expanded", "false");
      list.id = id;
      list.className = "team-picker-list";
      list.setAttribute("role", "listbox");
      list.hidden = true;
      const label = select.labels[0] || this.closest(".field")?.querySelector("label");
      if (label) {
        input.id = id + "-input";
        label.htmlFor = input.id;
      }
      const labelText = select.getAttribute("aria-label") || (label &&
        Array.from(label.childNodes).filter(node => node.nodeType === Node.TEXT_NODE)
          .map(node => node.textContent.trim()).filter(Boolean).join(" "));
      if (labelText) input.setAttribute("aria-label", labelText);
      select.hidden = true;
      this.append(input, this.link, list);
      select.addEventListener("change", () => this.sync());
      select.addEventListener("invalid", event => {
        event.preventDefault();
        input.focus();
      });
      input.addEventListener("focus", () => {
        input.select();
        this.loadStudioTeams();
        this.show("");
      });
      input.addEventListener("click", () => {
        this.loadStudioTeams();
        if (list.hidden) this.show("");
      });
      input.addEventListener("input", event => {
        event.stopPropagation();
        this.dirty = true;
        this.updateLink();
        this.validate();
        this.show(input.value);
      });
      input.addEventListener("change", event => event.stopPropagation());
      input.addEventListener("blur", () => {
        if (this.dirty && this.validate()) this.commit(this.exact());
        this.close();
      });
      input.addEventListener("keydown", event => {
        if (event.key === "Escape" && !list.hidden) {
          event.preventDefault();
          event.stopPropagation();
          this.sync();
        } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
          event.preventDefault();
          if (list.hidden) this.show(this.dirty ? input.value : "");
          const step = event.key === "ArrowDown" ? 1 : -1;
          this.highlight(Math.min(this.filteredOptions.length - 1, Math.max(0, this.active + step)));
        } else if (event.key === "Enter" && !list.hidden) {
          event.preventDefault();
          const option = this.filteredOptions[this.active] || this.exact();
          if (option || this.validate()) this.commit(option);
          else input.reportValidity();
        }
      });
      list.addEventListener("mousedown", event => event.preventDefault());
      list.addEventListener("click", event => {
        const item = event.target.closest("[data-index]");
        if (item) { event.preventDefault(); this.commit(this.filteredOptions[item.dataset.index]); }
      });
      this.observer = new MutationObserver(() => {
        if (!this.dirty || select.disabled) this.sync();
        else { this.validate(); if (!list.hidden) this.show(input.value); }
      });
    }
    async loadStudioTeams() {
      if (!this.hasAttribute("data-approved-studio-teams") || this.catalogState === "loading" || this.catalogState === "ready") return;
      this.catalogState = "loading";
      try {
        const teams = await approvedStudioTeams();
        if (!this.isConnected) { this.catalogState = ""; return; }
        const existing = new Set(Array.from(this.select.options, option => KTCustomKillTeams.parse(option.value)?.id));
        for (const { id, value, name } of teams) {
          if (!existing.has(id)) this.select.add(new Option(name, value));
        }
        const labels = KTCustomKillTeams.pickerLabels(Array.from(this.select.options, option => option.value));
        for (const option of this.select.options) {
          const team = KTCustomKillTeams.parse(option.value);
          if (team) option.textContent = labels.get(option.value);
        }
        if (!this.dirty && this.select.value) {
          this.input.value = this.select.selectedOptions[0].label;
          this.updateLink();
        }
        if (this.dirty) this.validate();
        // Updating available options must preserve the query and keyboard focus.
        this.observer.takeRecords();
        this.catalogState = "ready";
      } catch {
        this.catalogState = "error";
      }
      if (this.isConnected && !this.list.hidden) this.show(this.dirty ? this.input.value : "");
    }
    options() {
      return Array.from(this.select.options).filter(option => !option.disabled);
    }
    exact() {
      const typed = this.input.value.trim().toLocaleLowerCase();
      const matches = this.options().filter(option => option.label.trim().toLocaleLowerCase() === typed ||
        (typed && (option.dataset.aliases?.split("|").includes(typed) ||
          window.KTCustomKillTeams?.parse(option.value)?.name.trim().toLocaleLowerCase() === typed)));
      return matches.length === 1 ? matches[0] : undefined;
    }
    validate() {
      this.input.required = this.select.required;
      const valid = !this.input.value.trim() ? !this.select.required : Boolean(this.exact());
      const en = document.documentElement.lang.startsWith("en");
      this.input.setCustomValidity(valid ? "" : en ? "Choose a team from the list." : "Выберите команду из списка.");
      return valid;
    }
    updateLink() {
      // The same picker also holds roster IDs and initiative sides. Never infer a team from its label.
      const path = !this.dirty && this.select.value && window.KTEntityLinks?.teamPath(this.select.value);
      this.link.hidden = !path;
      if (!path) return this.link.removeAttribute("href");
      const en = document.documentElement.lang.startsWith("en");
      this.link.href = path;
      this.link.title = en ? "Open statistics for " + this.input.value : "Открыть статистику команды «" + this.input.value + "»";
      this.link.setAttribute("aria-label", this.link.title);
    }
    sync() {
      const { input, select } = this;
      this.dirty = false;
      input.disabled = select.disabled || select.inert;
      input.required = select.required;
      input.placeholder = this.options().find(option => !option.value)?.label ||
        (document.documentElement.lang.startsWith("en") ? "Search teams" : "Найти команду");
      input.value = select.value ? select.selectedOptions[0].label : "";
      input.setCustomValidity("");
      this.updateLink();
      this.close();
    }
    commit(option) {
      if (this.select.inert || this.select.disabled || option?.disabled || (!option?.value && this.select.required)) return;
      const value = option?.value || "";
      if (this.select.value !== value) {
        this.select.value = value;
        this.select.dispatchEvent(new Event("input", { bubbles: true }));
        this.select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      this.sync();
    }
    show(query) {
      const text = query.trim().toLocaleLowerCase();
      this.filteredOptions = this.options().filter(option => (!this.select.required || option.value) &&
        (option.label.toLocaleLowerCase().includes(text) || option.dataset.aliases?.includes(text))).sort((a, b) =>
        Number(Boolean(a.value)) - Number(Boolean(b.value)) ||
        Number(b.hasAttribute("data-pinned")) - Number(a.hasAttribute("data-pinned")) ||
        a.label.localeCompare(b.label, document.documentElement.lang || undefined, { sensitivity: "base", numeric: true }));
      this.active = -1;
      this.input.removeAttribute("aria-activedescendant");
      this.list.replaceChildren(...this.filteredOptions.map((option, index) => {
        const item = document.createElement("div");
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", "false");
        item.dataset.index = index;
        item.id = this.list.id + "-" + index;
        item.textContent = option.label;
        return item;
      }));
      if (!this.filteredOptions.length && this.catalogState !== "loading" && this.catalogState !== "error") this.list.textContent = document.documentElement.lang.startsWith("en") ? "No matches" : "Совпадений нет";
      if (this.catalogState === "error" || this.catalogState === "loading") {
        const status = document.createElement("div");
        status.setAttribute("role", "status");
        const en = document.documentElement.lang.startsWith("en");
        status.textContent = this.catalogState === "loading"
          ? en ? "Loading Studio teams…" : "Загружаем команды Studio…"
          : en ? "Click the field to retry loading Studio teams." : "Нажмите на поле, чтобы снова загрузить команды Studio.";
        this.list.prepend(status);
      }
      this.list.hidden = false;
      this.input.setAttribute("aria-expanded", "true");
    }
    highlight(index) {
      const options = this.list.querySelectorAll('[role="option"]');
      options[this.active]?.setAttribute("aria-selected", "false");
      this.active = index;
      const item = options[index];
      if (!item) return;
      item.setAttribute("aria-selected", "true");
      this.input.setAttribute("aria-activedescendant", item.id);
      item.scrollIntoView({ block: "nearest" });
    }
    close() {
      this.list.hidden = true;
      this.input.setAttribute("aria-expanded", "false");
      this.input.removeAttribute("aria-activedescendant");
    }
  }
  customElements.define("team-picker", TeamPicker);
  document.addEventListener("click", event => {
    const button = event.target.closest("[data-classified-help]");
    if (!button) return;
    const ru = button.dataset.classifiedHelp === "ru";
    const dialog = document.createElement("dialog");
    dialog.className = "classified-dialog";
    dialog.setAttribute("aria-labelledby", "classified-title");
    dialog.innerHTML = `<header><strong id="classified-title">${ru ? "Только Classified" : "Classified only"}</strong>
      <button type="button" aria-label="${ru ? "Закрыть" : "Close"}" autofocus>×</button></header>
      <p>${ru ? "Можно взять только команды из списка Classified текущего сезона. Команды Studio не допускаются."
        : "Choose a kill team from the current season’s Classified list. Studio teams are excluded."}</p>
      ${window.KTEntityLinks.classifiedTeamList()}`;
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
  document.addEventListener("reset", event => queueMicrotask(() => {
    event.target.querySelectorAll("team-picker").forEach(picker => picker.sync());
  }));
})();
