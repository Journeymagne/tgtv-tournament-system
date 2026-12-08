(function (root) {
  // Store the publication ID alongside the name shown when the team was selected.
  const selection = /^studio:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}):([\s\S]+)$/i;

  function parse(value) {
    const match = typeof value === "string" && selection.exec(value);
    return match ? { id: match[1].toLowerCase(), name: match[2] } : null;
  }

  function encode(id, name) {
    return `studio:${id}:${name}`;
  }

  function display(value) {
    return parse(value)?.name ?? value;
  }

  function pickerLabels(values) {
    const labels = new Map();
    const byName = new Map();
    for (const value of new Set(values)) {
      const team = parse(value);
      if (!team) { labels.set(value, value); continue; }
      const key = team.name.toLocaleLowerCase();
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push({ ...team, value });
    }
    for (const group of byName.values()) {
      for (const team of group) {
        const id = team.id.slice(0, 8);
        const shortIdUnique = !group.some(other => other.id !== team.id && other.id.startsWith(id));
        const suffix = group.length > 1 ? ` (${shortIdUnique ? id : team.id})` : "";
        labels.set(team.value, `${team.name} · Studio${suffix}`);
      }
    }
    return labels;
  }

  const api = { parse, encode, display, pickerLabels };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KTCustomKillTeams = api;
})(globalThis);
