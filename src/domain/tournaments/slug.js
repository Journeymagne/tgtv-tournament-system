function baseSlug(value) {
  const slug = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/['"`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "tournament";
}

async function uniqueSlug(value, isTaken) {
  const base = baseSlug(value);
  let slug = base;
  let suffix = 2;
  while (await isTaken(slug)) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
}

// HTML and API routes both occupy names in the tournament slug namespace.
const RESERVED_TOURNAMENT_SLUGS = new Set(["admin", "revision", "approved-kill-teams"]);
function tournamentSlug(value, isTaken) {
  return uniqueSlug(value, candidate => RESERVED_TOURNAMENT_SLUGS.has(candidate) || isTaken(candidate));
}

module.exports = { baseSlug, uniqueSlug, tournamentSlug };
