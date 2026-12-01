const fs = require("node:fs");
const path = require("node:path");
const { SERVICE_PATHS } = require("../domain/sites");
const documentation = require("../../docs/documentation/pages.json");
const pairingInstructions = require("../../public/pairing-instructions");

// Only release-owned help copy and the guides shown by the pairing screen enter
// this catalogue. URLs point to the screen where a visitor can follow the steps.
const documentationUrl = "/tournament#/documentation";
const cards = [
  {
    id: "portal", url: SERVICE_PATHS.home,
    ru: {
      title: "Что есть в KT Companion",
      text: "В главном меню выберите инструмент. В Турнирной системе находятся турниры, паринги и результаты. Откройте в её меню «Документация», чтобы прочитать историю обновлений, найти инструкции по парингу или скачать раскладки. В Студии можно собрать карточки команды, в Dice Generator — оформить D6, а в Тирлисте — распределить команды по тирам. Из главного меню также открываются Combat Lab, калькулятор инициативы, трекер активаций, FAQ и тренажёр Know Thy Kill Team."
    },
    en: {
      title: "Find a tool in KT Companion",
      text: "Choose a tool on the home page. The tournament system has events, pairings and results. Open Documentation in its menu for release notes, pairing instructions and printable terrain handouts. Studio creates team cards, Dice Generator designs a D6, and Tier List ranks teams in tiers. The home menu also opens Combat Lab, the initiative calculator, the activation tracker, the FAQ and Know Thy Kill Team training."
    }
  },
  {
    id: "account", url: "/account",
    ru: {
      title: "Войти или создать аккаунт",
      text: "Откройте «Единый аккаунт». Для входа укажите никнейм или подтверждённую почту и пароль. Для регистрации нажмите «Создать аккаунт», выберите никнейм, повторите пароль и укажите Telegram. Если форма запрашивает email, заполните и его. Аккаунт общий для разделов сайта."
    },
    en: {
      title: "Sign in or create an account",
      text: "Open the account page and sign in with your nickname or confirmed email and password. To register, choose Create account, enter a nickname and password, repeat the password and give your Telegram contact. Enter an email address if the form asks for one. The same account works across the site."
    }
  },
  {
    id: "password-recovery", url: "/account-email.html#forgot",
    ru: {
      title: "Восстановить пароль",
      text: "На странице входа нажмите «Забыли пароль?». Введите подтверждённую почту аккаунта, запросите ссылку и проверьте входящие и спам. По ссылке из письма задайте новый пароль и войдите снова. Если у аккаунта нет подтверждённого адреса, обратитесь к администратору."
    },
    en: {
      title: "Reset a forgotten password",
      text: "Select Forgot password on the sign-in page. Enter the confirmed email address for the account and request a reset link. Check your inbox and spam folder. Follow the link, set a new password and sign in again. If the account has no confirmed address, contact an administrator."
    }
  },
  {
    id: "feedback", url: "/tournament#/feedback",
    ru: {
      title: "Сообщить об ошибке или предложить улучшение сайта",
      text: "Администратор может открыть форму кнопкой «Написать в поддержку» в помощнике. Проверьте раздел портала и опишите, что вы сделали, что произошло и чего ожидали. Для предложения укажите нужное изменение. Чтобы отправить готовый текст, нажмите «Отправить обращение». Помощник покажет номер обращения. В Турнирной системе также есть страница «Обратная связь» с кнопкой «Отправить отзыв»."
    },
    en: {
      title: "Report a bug or suggest a site improvement",
      text: "Administrators can open the form by choosing Contact support in the assistant. Check the portal section and describe what you did, what happened and what you expected. For a feature request, describe the change you want. When the text is ready, select Send request. The assistant shows your request number. The Feedback page in the tournament system also has a Send feedback button."
    }
  },
  {
    id: "tournament-registration", url: "/tournament#/tournaments",
    ru: {
      title: "Найти турнир и зарегистрироваться",
      text: "Откройте «Турниры» и выберите опубликованное событие. Смотреть его можно без входа. Чтобы сыграть в одиночном турнире, войдите и нажмите «Присоединиться», пока регистрация открыта и есть места. Укажите контакт Telegram, выберите kill team и отправьте форму. Для командного турнира выберите регистрацию состава, укажите команду, игроков, их фракции и капитана."
    },
    en: {
      title: "Find and enter a tournament",
      text: "Open Tournaments and choose a published event. Guests can view it. To enter a solo event, sign in and select Join while registration is open and places are available. Enter your Telegram contact, choose a kill team and submit. For a team event, open Register roster, choose the team, players, factions and captain, then submit the roster."
    }
  },
  {
    id: "tournament-standings", url: "/tournament#/tournaments",
    ru: {
      title: "Посмотреть соперника, стол, раунды и турнирную таблицу",
      text: "Откройте турнир из списка. Вкладка «Обзор турнира» показывает текущий раунд. Во вкладке «Матчи» найдите нужный раунд и встречу, чтобы посмотреть соперника, назначенный стол и результат. Во вкладке «Таблица» показаны места участников. В командном турнире откройте «Составы», чтобы посмотреть список игроков. В одиночном турнире вкладка «Участники» доступна в «Администрировании» тем, кто может управлять участниками."
    },
    en: {
      title: "Find a round, opponent, table or tournament standings",
      text: "Open the event from Tournaments. Tournament Preview shows the current round. In Matches, find the round and fixture for your opponent, assigned table and result. Standings shows the participants’ places. In a team tournament, open Rosters for the player list. In a solo tournament, the Participants tab appears in Administration for users who can manage participants."
    }
  },
  {
    id: "event-calendar", url: "/tournament#/calendar",
    ru: {
      title: "Искать события по дате, городу или клубу",
      text: "В «Календаре» выберите месяц и дату или покажите все события месяца. В поиске введите название, город или клуб. Фильтры позволяют выбрать город и тип турнира. В карточке события показываются его подробности и местное время. Если турнир уже опубликован и связан с анонсом, нажмите «Открыть турнир»."
    },
    en: {
      title: "Find events by date, city or club",
      text: "In Calendar, choose a month and date or browse all events that month. Search by event name, city or club and filter by city or tournament type. Open an event for its details and local time. If the announcement is linked to a published tournament, select Open tournament."
    }
  },
  {
    id: "organizer-first-round", url: "/tournament#/tournaments",
    ru: {
      title: "Организатору — создать турнир и подготовить первый раунд",
      text: "Организатор с правом создания открывает раздел турниров в «Администрировании», задаёт формат и сохраняет черновик. Выберите «Опубликовать и открыть регистрацию», чтобы принимать заявки. После закрытия регистрации подготовьте пары первого раунда, проверьте соперников, сохраните пары и нажмите «Начать турнир». Уведомление игрокам отправляется при старте."
    },
    en: {
      title: "Set up a tournament and prepare round one",
      text: "With permission to create events, open the tournament section in Administration, set the format and create a draft. Publish and open registration to accept entries. After registration closes, prepare the first-round pairings, review the opponents and save the pairings. Start the tournament to notify players."
    }
  },
  {
    id: "captain-pairings", url: "/tournament#/mygames",
    ru: {
      title: "Где капитану открыть паринг матча",
      text: "Войдите в аккаунт капитана. В «Мои игры» найдите блок «Капитанские паринги», выберите встречу и нажмите «Открыть паринг». Кнопка «Как проходит паринг» показывает шаги для формата и версии именно этой встречи. По завершении назначений на странице встречи появляются личные игры."
    },
    en: {
      title: "Open a captain pairing for your match",
      text: "Sign in with the captain's account. In My Games, find Captain pairings, choose the match and select Open pairing. How pairing works shows the steps for that match's format and rules version. Once assignments are complete, the individual games appear on the match page."
    }
  },
  {
    id: "record-result", url: "/tournament#/mygames",
    ru: {
      title: "Внести или подтвердить результат своей игры",
      text: "Откройте раздел «Мои игры», найдите активный матч и нажмите «Ввести результат». Укажите фракции и очки обеих сторон за Crit, Kill и Tac Op, выберите основную операцию и заполните дополнительные поля матча. Проверьте итог и сохраните. В одиночном турнирном матче результат сохраняется сразу. В командной онлайн-игре и при подаче за товарища неиграющим капитаном результат проверяет другая сторона."
    },
    en: {
      title: "Enter or review your match result",
      text: "Find your active match in My Games and select Enter result. Fill in both sides' factions and Crit, Kill and Tac Op points, choose the primary operation and complete any other fields shown for the match. Check the total and save. Solo tournament results are saved immediately. Online team results and results submitted for a teammate by a non-playing captain require review by the other side."
    }
  },
  {
    id: "challenge-player", url: "/tournament#/mygames",
    ru: {
      title: "Найти соперника и отправить вызов",
      text: "Войдите и откройте «Мои игры». В форме нового вызова найдите игрока по имени или контакту и нажмите «Вызвать». Исходящий вызов появится в отправленных, соперник сможет принять его во входящих. После принятия встреча появится в активных матчах."
    },
    en: {
      title: "Find an opponent and send a challenge",
      text: "Sign in and open My Games. In New challenge, search by player name or contact and select Challenge. Your invitation appears in Sent challenges. The opponent can accept it in Incoming challenges. Accepted matches appear under Active matches."
    }
  },
  {
    id: "player-teams", url: "/tournament#/teams",
    ru: {
      title: "Создать команду игроков и пригласить участника",
      text: "Войдите в Турнирную систему, откройте «Команды» и нажмите «Создать команду». Укажите название и сохраните команду. Лидер может открыть профиль команды и в блоке «Пригласить игрока» найти участника и отправить приглашение. Игрок принимает его в разделе входящих приглашений."
    },
    en: {
      title: "Create a player team and invite a member",
      text: "Sign in, open Teams in the tournament system and select Create a team. Enter a team name and save. The team leader can open the team's profile, find the player under Invite a player and send an invitation. The recipient accepts it in Incoming invitations."
    }
  },
  {
    id: "player-rankings", url: "/tournament#/leaderboard",
    ru: {
      title: "Посмотреть рейтинг игрока или команды",
      text: "Откройте «Таблица лидеров» в Турнирной системе. Выберите игроков или команды и нужный рейтинг — общий, IRL или TTS. Откройте профиль из таблицы, чтобы посмотреть статистику и историю игр. Просмотр публичных профилей доступен гостям."
    },
    en: {
      title: "Look up a player or team in the rankings",
      text: "Open Leaderboard in the tournament system. Select players or teams and choose the combined, IRL or TTS ranking. Open a profile from the table to see statistics and match history. Public profiles are visible to guests."
    }
  },
  {
    id: "game-statistics", url: "/tournament#/stats",
    ru: {
      title: "Посмотреть винрейты kill team и статистику Tac Ops",
      text: "Откройте «Статистика» в Турнирной системе. Выберите общий срез, IRL или TTS. В разделе винрейтов можно сравнить kill team, а в разделе Tac Ops — посмотреть, как часто игроки выбирают операции и какие очки набирают."
    },
    en: {
      title: "Compare kill team win rates and Tac Op statistics",
      text: "Open Stats in the tournament system. Choose combined, IRL or TTS games. The win-rate view compares kill teams. The Tac Ops view shows how often players choose an operation and how many points they score."
    }
  },
  {
    id: "telegram-link", url: "/tournament#/profile",
    ru: {
      title: "Привязать Telegram к аккаунту",
      text: "Войдите на сайт и откройте турнирный профиль. В разделе Telegram нажмите «Подключить Telegram», откройте бота по полученной ссылке и нажмите Start. Вернитесь в профиль, проверьте показанный аккаунт Telegram и подтвердите подключение. Здесь же выбираются категории уведомлений."
    },
    en: {
      title: "Connect Telegram to your account",
      text: "Sign in on the website and open your tournament profile. In Telegram, choose Connect Telegram, follow the link to the bot and press Start. Return to the profile, check the Telegram account shown and confirm the connection. You can also choose which notifications to receive there."
    }
  },
  {
    id: "telegram-mini-app", url: "/miniapp",
    ru: {
      title: "Открыть игры, турнир и таблицу в Telegram Mini App",
      text: "Мини-приложение использует турнирный аккаунт сайта. Для входа из Telegram подтвердите привязку в турнирном профиле. В «Мои игры» доступны назначенные матчи и ввод результатов, в «Мой турнир» — раунд и ближайшие игры, в «Таблица» — места участников. Для регистрации на турнир и капитанского паринга откройте полную версию сайта."
    },
    en: {
      title: "Use My Games, My Tournament and Standings in the Telegram Mini App",
      text: "The Mini App uses your tournament account. To open it inside Telegram, confirm the connection in your website profile. My Games shows assigned matches and result entry. My Tournament shows the round and upcoming games. Standings shows placings. Open the full website for tournament registration and captain pairings."
    }
  },
  {
    id: "studio", url: SERVICE_PATHS.studio,
    ru: {
      title: "Создать карточки команды или найти команду в Студии",
      text: "В КТ Студии откройте «Редактор», чтобы подготовить команду и карточки оперативников. Меню «Экспорт» предлагает PDF для печати и Tabletop Simulator. Войдите, чтобы сохранять серверные черновики и публиковать команды. Чтобы найти готовую публикацию, откройте «Библиотека» и введите название или слова из описания."
    },
    en: {
      title: "Create operative cards or find a team in Studio",
      text: "Open Editor in Kill Team Studio to work on a team and its operative cards. The Export menu offers printable PDF and Tabletop Simulator formats. Sign in to save online drafts or publish a team. To find a published team, open Library and search by title or description."
    }
  },
  {
    id: "dice-generator", url: SERVICE_PATHS.dice,
    ru: {
      title: "Создать D6 с логотипом и перенести кубик в Tabletop Simulator",
      text: "В Dice Generator выберите логотип опубликованной команды или загрузите свою картинку. Выберите грань, цвет и размер, затем нажмите «Скачать развёртку PNG». Для ссылки войдите и нажмите «Подготовить кубик для TTS». PNG-ссылку вставьте в поле Image объекта Custom Dice D6 в TTS. Ссылку набора принимает кнопка IMPORT TEAM на KT Studio Importer."
    },
    en: {
      title: "Design a custom D6 and import it into Tabletop Simulator",
      text: "In Dice Generator, select a published team's logo or upload an image. Choose the face, colour and size and download the PNG texture. To create a hosted link, sign in and prepare the die for TTS. Put the PNG link in the Image field of a Custom Dice D6 in TTS. Use the pack link with IMPORT TEAM on the KT Studio Importer."
    }
  },
  {
    id: "tier-list", url: SERVICE_PATHS.tierlist,
    ru: {
      title: "Сделать, сохранить или скачать тирлист",
      text: "В «Тирлисте» перетащите команды из нижнего пула в ряды S, A, B, C или F. На сенсорном экране сначала удержите фигурку. Нажатие на карточку открывает статистику команды. Укажите название и сезон. Нажмите «Скачать JPEG», чтобы сохранить тирлист картинкой. Эта кнопка и редактирование черновика в браузере доступны гостям. После входа нажмите «Сохранить», чтобы открыть список на другом устройстве в разделе «Мои тирлисты». Сохранённый список доступен владельцу."
    },
    en: {
      title: "Build, save or download a tier list",
      text: "Drag teams from the pool into rows S, A, B, C or F. On touchscreens, hold a miniature before dragging it. Tap a card to open the team's statistics. Set the title and season. Select Download JPEG to save the tier list as an image. Guests can use this button and edit a local draft. Sign in and select Save to open the list in My tier lists on another device. Saved lists are private to their owner."
    }
  },
  {
    id: "rules-faq", url: SERVICE_PATHS.faq,
    ru: {
      title: "Найти разъяснение по правилу в FAQ",
      text: "Откройте TTS Community FAQ и введите правило, способность или игровую ситуацию в поиск. В фильтрах можно выбрать команду, тему и источник. Для официальных разъяснений выберите «Official · GW», для решений сообщества — «Community FAQ». Вкладка «Инфо» объясняет обозначения."
    },
    en: {
      title: "Find a rules clarification in the FAQ",
      text: "Open TTS Community FAQ and search for a rule, ability or game situation. Filter by team, topic and source. Select Official · GW for official clarifications or Community FAQ for community rulings. The Info tab explains the labels."
    }
  },
  {
    id: "training", url: SERVICE_PATHS.training,
    ru: {
      title: "Тренироваться в Know Thy Kill Team и разбирать ошибки",
      text: "Выберите курс и сложность, начните тренировку и нажимайте «Проверить ответ», чтобы увидеть объяснение и источник. К вопросам можно вернуться через банк и фильтр «Мои ошибки». Гостевой прогресс привязан к браузеру. Чтобы накапливать прогресс на разных устройствах, входите в один аккаунт перед тренировкой."
    },
    en: {
      title: "Practise in Know Thy Kill Team and review mistakes",
      text: "Select a course and difficulty and start a session. Use Check answer to see the explanation and its source. In the question bank, filter by My mistakes to review past errors. Guest progress stays in the browser. Sign in before training to build progress in the same account across devices."
    }
  },
  {
    id: "combat-calculator", url: SERVICE_PATHS.combat,
    ru: {
      title: "Посчитать вероятность урона в Combat Lab",
      text: "Откройте КТ Калькулятор и выберите стрельбу, ближний бой или симуляцию дуэли. Укажите параметры участников. В дуэли можно выбрать оперативников, игровое оружие, оставшиеся раны и укрытие. Нажмите «Рассчитать», чтобы увидеть результат. Через «Поделиться» можно скопировать ссылку на расчёт."
    },
    en: {
      title: "Calculate damage probabilities in Combat Lab",
      text: "Open the combat calculator and choose shooting, fighting or a simulated duel. Set the participants' profiles. In the duel simulator you can select operatives, game weapons, remaining wounds and cover. Select Calculate to see the result. Use Share to copy a link to the calculation."
    }
  },
  {
    id: "initiative", url: SERVICE_PATHS.initiative,
    ru: {
      title: "Сравнить шансы игроков на инициативу",
      text: "В калькуляторе инициативы отметьте доступные каждому игроку карты, перебросы и модификаторы. Укажите, кто выигрывает ничьи, и выберите число симуляций. Нажмите «Рассчитать», чтобы увидеть вероятность победы каждого игрока в броске на инициативу."
    },
    en: {
      title: "Compare the players' initiative odds",
      text: "In Initiative Calculator, select each player's cards, re-rolls and modifiers. Set who wins ties and choose a simulation count. Select Calculate to see each player's estimated chance of winning initiative."
    }
  },
  {
    id: "activation-tracker", url: SERVICE_PATHS.tracker,
    ru: {
      title: "Посмотреть порядок активаций и окна Counteract",
      text: "В Activation Tracker укажите число своих активаций, число активаций соперника и кто ходит первым. Трекер выстраивает порядок активаций и показывает окна Counteract после того, как у одной стороны закончатся готовые оперативники."
    },
    en: {
      title: "See the activation order and Counteract windows",
      text: "Enter your activation count, the opponent's count and who goes first in Activation Tracker. The tracker displays the order and marks Counteract windows once one side runs out of ready operatives."
    }
  },
  {
    id: "handouts", pageId: "handouts", url: documentationUrl + "/handouts",
    ru: {
      title: "Скачать раскладки террейна для печати",
      text: "В документации турниров откройте «Раскладки». Англоязычные памятки охватывают WTC Open, Volkus, Tomb World, WTC Into the Dark и Octarius. Файл A5 содержит по одной зоне на страницу. Файл A4 уже свёрстан по две памятки на лист. Печатайте его в альбомной ориентации с масштабом 100% и одной страницей PDF на лист."
    },
    en: {
      title: "Download printable killzone terrain handouts",
      text: "Open Handouts in tournament documentation for the English references for WTC Open, Volkus, Tomb World, WTC Into the Dark and Octarius. The A5 file has one killzone per page. The A4 file already has two handouts per sheet. Print that file in landscape at 100% with one PDF page per sheet."
    }
  }
];

const pairingFormats = {
  "wtc-3x3": "wtc",
  "sword-shield-classic": "classic",
  "doubles": "doubles",
  "manual-3x3": "manual",
  "wtc-doubles-tts": "wtcDoublesTts",
  "wtc-doubles-irl": "wtcDoublesIrl"
};

const recoveryHeadings = {
  ru: {
    "Отменить последнее действие": "pairing-undo-step",
    "Сбросить паринг": "pairing-reset-match",
    "Откатить раунд": "tournament-undo-round"
  },
  en: {
    "Undo last action": "pairing-undo-step",
    "Reset pairing": "pairing-reset-match",
    "Undo round": "tournament-undo-round"
  }
};

// The browser opens this document for a citation. Read the same release-owned
// sections into the prompt so that the explanation and its source stay in sync.
function recoverySources(language) {
  const filename = path.join(__dirname, "../../docs/documentation", language, "pairing-instructions.md");
  const markdown = fs.readFileSync(filename, "utf8");
  const sources = [];
  for (const section of markdown.split(/^## /m).slice(1)) {
    const newline = section.indexOf("\n");
    const title = section.slice(0, newline).trim();
    const id = recoveryHeadings[language][title];
    if (id) sources.push({ id, title, text: section.slice(newline + 1).trim(), url: documentationUrl + "/pairing-instructions" });
  }
  return sources;
}

function loadSources({ locale } = {}) {
  const language = locale === "ru" ? "ru" : "en";
  const published = new Set(documentation[language].filter(page => !page.archived).map(page => page.id));
  const sources = cards
    .filter(card => !card.pageId || published.has(card.pageId))
    .map(card => ({ id: card.id, url: card.url, ...card[language] }));

  if (published.has("pairing-instructions")) {
    sources.push(...recoverySources(language));
    for (const [id, format] of Object.entries(pairingFormats)) {
      const guide = pairingInstructions.guides[language][format];
      sources.push({
        id: "pairing-" + id,
        title: (language === "ru" ? "Паринг · " : "Pairing · ") + guide.title,
        url: documentationUrl + "/pairing-instructions",
        text: guide.steps.map((step, index) => `${index + 1}. ${step}`).join("\n")
      });
    }
  }
  return sources;
}

module.exports = { loadSources };
