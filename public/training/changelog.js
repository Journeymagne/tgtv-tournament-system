(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KTTrainingChangelog = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const entries = [
    {
      date: '2026-12-19',
      version: '1.10.23',
      ru: { title: 'Английская версия тренажёра', items: [
        'Перевели подписи к статистике, результаты, историю сессий, источники и сообщения об ошибках.',
        'Обновили английские формулировки KT-018 и KT-026. История сохраняет прежние версии вопросов.'
      ] },
      en: { title: 'English translation updates', items: [
        'Statistics, results, session history, sources and error messages now have English labels.',
        'Updated the English wording of KT-018 and KT-026. Past sessions keep the original question versions.'
      ] }
    },
    {
      date: '2026-12-19',
      version: '1.10.22',
      ru: { title: 'Blades of Khaine', items: [
        'В новом курсе 98 вопросов по правилам команды и FAQ на русском и английском.',
        'Рекрут — 21 вопрос, Боец — 31, Ветеран — 30, Эксперт — 16. Можно тренироваться на одном уровне или смешать все четыре.'
      ] },
      en: { title: 'Blades of Khaine', items: [
        'The new course covers team rules and FAQ rulings in 98 questions in English and Russian.',
        'Recruit has 21 questions, Trooper 31, Veteran 30 and Expert 16. Choose one level or mix all four.'
      ] }
    },
    {
  "date": "2026-12-07",
  "version": "1.10.7",
  "ru": {
    "title": "Approved Ops 2026",
    "items": [
      "Добавлены 23 вопроса по всем 12 новым Tac Ops и их английские переводы.",
      "Отдельный курс «Знаток Approved Ops 2026» доступен всем. Звание выдаётся за один верный ответ на каждый вопрос.",
      "Для новых аккаунтов вопросы входят и в общий курс. Прежним пользователям они доступны отдельным курсом.",
      "Вопросы по Tac Ops 2025 сняты с выдачи. История ответов, XP и заслуженные звания сохранены."
    ]
  },
  "en": {
    "title": "Approved Ops 2026",
    "items": [
      "Added 23 questions covering all 12 new Tac Ops, with matching English wording.",
      "The separate Approved Ops 2026 expert course is available to everyone. Earn the title with one correct answer to each question.",
      "New accounts also receive these questions in the general course. Existing accounts can take the separate course.",
      "Approved Ops 2025 Tac Op questions are retired. Answer history, XP and earned titles are retained."
    ]
  }
},
    {
      date: '2026-11-13', version: '1.5.19',
      ru: { title: 'Редактура вопросов и история обновлений', items: [
        'В тренажёре появилась отдельная вкладка «Что нового». Здесь собраны изменения KnowThyKT и базы вопросов.',
        'Уточнены формулировки, варианты ответов и английские переводы 13 вопросов, на которых часто ошибались.',
        'Все 7 вопросов про Portable Barricade исключены из тренировок и требований курса.',
        'История ответов, заработанный XP и заслуженные звания сохранены. Для прежних редакций вопросов сохраняются их английские переводы.'
      ] },
      en: { title: 'Question wording and update history', items: [
        'The trainer now has a dedicated “What’s new” tab for KnowThyKT and question-bank updates.',
        'Clarified wording, answer options and English translations for 13 questions with frequent mistakes.',
        'All 7 Portable Barricade questions are excluded from training and course requirements.',
        'Answer history, earned XP and titles are retained. Historical question revisions keep their matching English translations.'
      ] }
    },
    {
      date: '2026-11-13',
      ru: { title: 'Первое редакторское ревью банка', items: [
        'После проверки жалоб исправлены и возвращены в пул 22 вопроса.',
        'Составной вопрос kt-265 разделён на два задания. Новый kt-301 отдельно проверяет ограничения на повтор бесплатного действия.',
        'Уточнены видимость, движение по террейну, действия перед удалением оперативника и взаимодействия правил оружия.'
      ] },
      en: { title: 'Initial question-bank review', items: [
        'Reviewed player reports, corrected 22 questions and returned them to the active pool.',
        'Split the compound question kt-265 into two exercises. The new kt-301 separately covers restrictions on repeating a free action.',
        'Clarified visibility, terrain movement, actions before an operative is removed and weapon-rule interactions.'
      ] }
    },
    {
      date: '2026-10-22',
      ru: { title: 'Расширение учебного курса', items: [
        'В исходный курс включены 200 дополнительных вопросов: банк общих правил расширен до 300 заданий четырёх уровней сложности.',
        'Ситуации сопровождаются объяснением ответа и ссылкой на раздел правил.'
      ] },
      en: { title: 'Expanded training course', items: [
        'Added 200 questions to the original course, expanding the core-rules bank to 300 exercises across four difficulty levels.',
        'Each scenario includes an answer explanation and a reference to the relevant rules section.'
      ] }
    }
  ];
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  function render(locale) {
    const language = locale === 'en' ? 'en' : 'ru';
    const english = language === 'en';
    const dateFormat = new Intl.DateTimeFormat(english ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `<section class="training-changelog" data-ui-skip>
      <div class="page-heading"><div><span class="eyebrow">KNOW THY KILL TEAM</span><h1>${english ? 'KnowThyKT updates' : 'Обновления KnowThyKT'}</h1><p>${english ? 'Updates to the trainer and its question bank.' : 'История изменений тренажёра и базы вопросов.'}</p></div></div>
      <div class="training-changelog-list">${entries.map(entry => {
        const text = entry[language];
        const date = dateFormat.format(new Date(entry.date + 'T12:00:00Z'));
        return `<article class="panel training-changelog-entry"><header><time datetime="${entry.date}">${escape(date)}</time>${entry.version ? `<span class="training-changelog-version">${escape(entry.version)}</span>` : ''}</header><h2>${escape(text.title)}</h2><ul>${text.items.map(item => `<li>${escape(item)}</li>`).join('')}</ul></article>`;
      }).join('')}</div>
    </section>`;
  }
  return { render };
});
