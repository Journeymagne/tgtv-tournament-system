const { defaultPages } = require("../../domain/documentation");

const releaseNotes = {"en": "## 1.10.44 - 25 December 2026\n\n- One menu with all services now sits on the left of every page. On phones, the menu button opens it. Before, moving between services meant going through the home page.\n- On phones, the header takes one row. Tap your avatar to open your profile, language, theme and sign-out.\n- The Statistics section opens faster, and switching between TTS and In person updates only the tables.\n- Profile statistics now show results by killzone. Yearly versions of the same killzone are counted together.\n- New \"67%\" achievement: a player earns it when their profile shows a win rate of exactly 67% after a match. At least 10 games are required.\n- You can delete your own account in profile settings. The site first explains what will be lost, then asks for your password.\n- The \"Opponent did not show up\" button is at the top of the result form. If a player registered one kill team for a tournament, the site selects it automatically.\n- The notification bell now appears on tournament, team and archive pages opened by a direct link. A sideways swipe closes the notification panel.\n- If someone signs in to another account in a different tab, the site asks you to reload the page and does not record your action under the other name.\n- Error messages follow the language of the page. Dates and page switches look the same in every section.\n- On phones, broken words, small captions, cramped buttons and long names running off the screen are fixed.\n- Combat Lab is now called KT Calculator everywhere. Killzone Studio is temporarily closed; saved maps are kept.", "ru": "## 1.10.44 - 25 декабря 2026\n\n- Слева на каждой странице появилось общее меню всех сервисов. На телефоне оно открывается кнопкой меню, раньше из одного сервиса в другой приходилось идти через главную.\n- На телефоне шапка занимает одну строку. Профиль, язык, тема и выход открываются по нажатию на аватар.\n- Раздел «Статистика» открывается быстрее, а переключение TTS и «Вживую» обновляет только таблицы.\n- В статистике профиля появились результаты по киллзонам. Версии одной киллзоны за разные годы считаются вместе.\n- Новое достижение «67%»: его получает игрок, у которого после очередной игры профиль показывает ровно 67% побед. Нужно сыграть не меньше 10 игр.\n- В настройках профиля можно удалить свой аккаунт. Сайт сначала предупредит о последствиях, затем попросит пароль.\n- Кнопка «Соперник не пришёл» стоит в начале формы результата. Если игрок заявил на турнир одну команду, сайт подставляет её сам.\n- Колокольчик уведомлений виден на страницах турниров, команд и архива, открытых по прямой ссылке. Панель уведомлений закрывается смахиванием вбок.\n- Если в другой вкладке вошли под другим аккаунтом, сайт просит обновить страницу и не записывает действие на чужое имя.\n- Сообщения об ошибках приходят на языке страницы. Даты и переключатели страниц выглядят одинаково во всех разделах.\n- На телефонах исправлены переносы слов, мелкие подписи, тесные кнопки и вылезающие за край длинные имена.\n- Combat Lab теперь везде называется «КТ Калькулятор». Killzone Studio временно закрыта, сохранённые карты не удалены."};

module.exports = {
  version: 217,
  name: "services_menu_release_notes",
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
      if (/^##[ \t]+v?1\.10\.44(?=[ \t\r\n]|$)/mi.test(current.markdown)) continue;
      const firstRelease = current.markdown.search(/^##[ \t]+v?\d+\.\d+\.\d+(?=[ \t\r\n]|$)/mi);
      const markdown = firstRelease < 0
        ? current.markdown + "\n\n" + note + "\n"
        : current.markdown.slice(0, firstRelease) + note + "\n\n" + current.markdown.slice(firstRelease);
      await client.query(`UPDATE tournaments.documentation_pages SET markdown=$2, version=version+1, updated_at=NOW()
        WHERE page_id='changelog' AND locale=$1`, [locale, markdown]);
    }
  }
};
