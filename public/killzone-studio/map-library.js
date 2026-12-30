(async function () {
  "use strict";
  const account = window.KillzoneAccount;
  const list = document.getElementById("mapList");
  const status = document.getElementById("libraryStatus");
  const more = document.getElementById("moreMaps");
  const mine = new URLSearchParams(location.search).get("scope") === "mine";
  document.getElementById(mine ? "myMaps" : "publicMaps").setAttribute("aria-current", "page");
  await account.ready;
  if (mine && !account.user) {
    status.textContent = "Войдите в Компаньон, чтобы открыть свои карты.";
    const login = document.getElementById("libraryLogin");
    login.href = account.loginUrl();
    login.hidden = false;
    return;
  }
  let offset = 0;
  const ids = new Set();
  async function load() {
    more.disabled = true;
    more.textContent = "Показать ещё";
    status.textContent = "Загрузка карт…";
    try {
      const query = new URLSearchParams({scope:mine ? "mine" : "public", offset:String(offset)});
      const data = await account.request(account.api + "?" + query);
      if (!Array.isArray(data.maps)) throw Error();
      for (const map of data.maps) {
        if (ids.has(map.id)) continue;
        ids.add(map.id);
        const row = document.createElement("li");
        const title = document.createElement("a");
        title.href = "./?" + new URLSearchParams({map:map.id});
        title.textContent = map.title;
        const details = document.createElement("small");
        const date = new Date(map.updatedAt);
        if (map.author?.name) {
          if (Number.isSafeInteger(map.author.id) && map.author.id > 0) {
            const author = document.createElement("a");
            author.href = "/tournament#/players/" + map.author.id;
            author.textContent = map.author.name;
            details.append(author);
          } else details.append(map.author.name);
        }
        const meta = [mine ? (map.published ? "Опубликована" : "Личная") : "",
          Number.isNaN(date.valueOf()) ? "" : date.toLocaleDateString("ru-RU")].filter(Boolean).join(" · ");
        if (meta) details.append((map.author?.name ? " · " : "") + meta);
        row.append(title, details);
        list.append(row);
      }
      offset = data.nextOffset;
      more.hidden = offset == null;
      status.textContent = !list.children.length
        ? (mine ? "Пока нет сохранённых карт. Откройте редактор, чтобы создать первую." : "Пока нет опубликованных карт.")
        : "Показано карт: " + list.children.length;
    } catch {
      status.textContent = "Не удалось загрузить карты.";
      more.hidden = false;
      more.textContent = "Повторить загрузку";
    } finally {
      more.disabled = false;
    }
  }
  more.addEventListener("click", load);
  await load();
})();
