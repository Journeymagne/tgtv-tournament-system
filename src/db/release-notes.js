const { defaultPages } = require("../domain/documentation");

// Keep each release's text in its migration. Existing editorial introductions
// and manual changes must survive both upgrades and migration replays.
module.exports = function releaseNotes(version, releaseVersion, notes) {
  const heading = new RegExp("^##[ \\t]+v?" + releaseVersion.replaceAll(".", "\\.") + "(?=\\s|$)", "mi");
  return {
    version, name: "release_notes_" + releaseVersion.replaceAll(".", "_"), releaseVersion,
    async up(client) {
      for (const locale of ["ru", "en"]) {
        const { rows: [page] } = await client.query(
          "SELECT markdown FROM tournaments.documentation_pages WHERE page_id='changelog' AND locale=$1 FOR UPDATE",
          [locale]
        );
        if (!page) {
          const seed = defaultPages().find(item => item.id === "changelog" && item.locale === locale);
          await client.query("INSERT INTO tournaments.documentation_pages (page_id,locale,category,title,summary,markdown,position) VALUES ($1,$2,$3,$4,$5,$6,0) ON CONFLICT (page_id,locale) DO NOTHING",
            [seed.id, locale, seed.category, seed.title, seed.summary, seed.markdown]);
          continue;
        }
        if (heading.test(page.markdown)) continue;
        const index = page.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=\s|$)/mi);
        const markdown = index < 0 ? page.markdown + "\n\n" + notes[locale] + "\n"
          : page.markdown.slice(0, index) + notes[locale] + "\n\n" + page.markdown.slice(index);
        await client.query("UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW() WHERE page_id='changelog' AND locale=$1",
          [locale, markdown]);
      }
    }
  };
};
