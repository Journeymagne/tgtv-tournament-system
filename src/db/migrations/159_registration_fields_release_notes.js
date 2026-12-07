const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {
  "ru": "## 1.10.10 — 7 декабря 2026\n\n- В настройках турнира организатор может добавить в анкету регистрации текстовые поля, списки и флажки, изменить их порядок и выбрать обязательные вопросы.\n- Ответы сохраняются вместе с заявкой. В личном турнире они доступны в разделе «Участники», в командном — в разделе «Составы». В поданной заявке сохраняется исходная формулировка вопроса.\n- В поле «Контакт для связи» игрок может указать телефон, почту или мессенджер. Организатор видит контакт рядом с ником игрока.",
  "en": "## 1.10.10 — 7 December 2026\n\n- Organizers can add text fields, dropdowns and checkboxes to tournament registration, reorder them and choose which questions are required.\n- Answers are saved with each entry. Organizers can open them under Participants for individual tournaments or Rosters for team tournaments. Submitted answers retain the original question labels.\n- Players can enter a phone number, email address or messenger handle under Contact details. Organizers see the contact beside the player's name."
};

module.exports = {
  version: 159,
  name: "registration_fields_release_notes",
  async up(client) {
    for (const [locale, note] of Object.entries(releaseNotes)) {
      const { rows: [current] } = await client.query(
        "SELECT markdown FROM tournaments.documentation_pages WHERE page_id='changelog' AND locale=$1 FOR UPDATE",
        [locale]
      );
      if (!current) {
        const page = defaultPages().find(page => page.id === "changelog" && page.locale === locale);
        await client.query(`INSERT INTO tournaments.documentation_pages
          (page_id, locale, category, title, summary, markdown, position)
          VALUES ($1, $2, $3, $4, $5, $6, 0) ON CONFLICT (page_id, locale) DO NOTHING`,
          [page.id, locale, page.category, page.title, page.summary, page.markdown]);
        continue;
      }
      if (/^##[ \t]+v?1\.10\.10(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
