/* Shared UI copy. Translate interface text in place: never replace a form,
   change a field value, or translate authored team/card content. */
(function () {
  "use strict";
  const pairs = [
    ["Единый аккаунт", "Companion account"], ["Единый аккаунт · KT Companion", "Companion account · KT Companion"],
    ["KT Companion — инструменты для Kill Team", "KT Companion — Kill Team tools"],
    ["Калькулятор инициативы Kill Team — KT Companion", "Kill Team Initiative Calculator — KT Companion"],
    ["Трекер активаций Kill Team — KT Companion", "Kill Team Activation Tracker — KT Companion"],
    ["TTS Community FAQ для Kill Team — KT Companion", "TTS Community FAQ for Kill Team — KT Companion"],
    ["Поворот логотипа", "Logo rotation"],
    ["По часовой стрелке на выбранной грани. Повторно загружать картинку не нужно.", "Clockwise on the selected face. No need to upload the image again."],
    ["Тирлисты", "Tier lists"],
    ["Распределяйте команды по тирам и сохраняйте личные списки с выбором сезона.", "Rank teams and save personal tier lists by season."],
    ["КТ Калькулятор", "KT Calculator"],
    ["Вероятности стрельбы и ближнего боя, симуляции дуэлей оперативников с оружием и правилами команд.", "Shooting and melee probabilities, operative duels with weapons and team rules."],
    ["Инструменты для Warhammer Kill Team: боевые расчёты, инициатива, активации, турниры, создание собственных команд и FAQ. Проект сообщества", "Tools for Warhammer Kill Team: combat probabilities, initiative, activations, tournaments, custom teams and FAQ. A community project by"],
    ["Почта и доступ", "Email & access"], ["Каталог расстановок", "Layout catalogue"],
    ["Размер цифр и точек", "Number and pip size"],
    ["Логотип можно увеличить до 200%. Части за краями грани обрезаются.", "The logo can be enlarged to 200%. Parts beyond the face edges are cropped."],
    ["Страницы каталога команд", "Team catalog pages"],
    ["Предыдущая страница команд", "Previous page of teams"], ["Следующая страница команд", "Next page of teams"],
    ["Количество одинаковых кубиков при импорте набора или объекта TTS. При ручном импорте PNG создаётся один кубик.", "Number of identical dice when importing a pack or TTS object. A manual PNG import creates one die."],
    ["Подготовить кубик для TTS", "Prepare die for TTS"], ["PNG для Custom Dice → Image", "PNG for Custom Dice → Image"],
    ["Копировать PNG-ссылку", "Copy PNG link"], ["Импортировать весь набор", "Import the whole pack"],
    ["Вставь эту ссылку в поле Image у Custom Dice и выбери D6. Получится один кубик.", "Paste this link into the Custom Dice Image field and select D6. This creates one die."],
    ["Ссылка для KT Studio Importer → IMPORT TEAM", "Link for KT Studio Importer → IMPORT TEAM"],
    ["Эта ссылка загружает набор через блок импортёра. В поле Image нужна PNG-ссылка выше.", "This link loads the pack through the importer block. The Image field needs the PNG link above."],
    ["Копировать ссылку набора", "Copy pack link"], ["Открыть экспорт", "Open export"],
    ["Кубик готов. Выбери PNG для Custom Dice или импорт всего набора.", "Die ready. Choose PNG for Custom Dice or import the whole pack."],
    ["Обсуждение", "Discussion"], ["Обзоры", "Reviews"], ["Генератор кубов", "Dice Generator"], ["Кубик с логотипом", "Die with team logo"],
    ["Соберите кубик с логотипом команды, выберите цвета и импортируйте его в Tabletop Simulator.", "Build a die with your team logo, choose its colors and import it into Tabletop Simulator."],
    ["← Все инструменты", "← All tools"], ["Генератор кубов для Tabletop Simulator — KT Companion", "Dice Generator for Tabletop Simulator — KT Companion"],
    ["Настрой D6, добавь логотип и перенеси кубик на стол.", "Customize a D6, add a logo and bring it to the table."],
    ["Оформление", "Appearance"], ["Название кубика", "Die name"], ["Цвет кубика", "Die color"], ["Цвет точек", "Pip color"],
    ["Обозначения", "Markings"], ["Точки", "Pips"], ["Цифры", "Numbers"], ["Логотип на грани", "Logo face"], ["Без логотипа", "No logo"],
    ["Размер логотипа", "Logo size"], ["Перекрасить логотип в цвет точек", "Tint the logo with the pip color"],
    ["Размер, мм", "Size, mm"], ["Кубиков в наборе", "Dice in pack"], ["Логотип команды", "Team logo"],
    ["Выбранный логотип", "Selected logo"], ["Логотип не выбран", "No logo selected"],
    ["Логотип заменит обозначение выбранной грани.", "The logo replaces the marking on the chosen face."],
    ["Найти опубликованную команду", "Find a published team"], ["Найти", "Search"],
    ["Загрузить по ссылке", "Load from a link"], ["Ссылка на опубликованную команду", "Published team link"],
    ["Загрузить логотип", "Load logo"], ["Загрузить свой PNG / JPG", "Upload your PNG / JPG"], ["Убрать", "Remove"],
    ["Предпросмотр", "Preview"], ["Сбросить ракурс", "Reset view"],
    ["Предпросмотр кубика. Перетаскивайте мышью или используйте стрелки для вращения.", "Die preview. Drag or use arrow keys to rotate."],
    ["Потяни кубик, чтобы повернуть. Все шесть граней — ниже.", "Drag the die to rotate it. All six faces are shown below."],
    ["Перенести в TTS", "Bring to TTS"], ["Ссылка сохраняет текущий дизайн. После правок создай новую.", "A link saves the current design. Create a new one after editing."],
    ["Скачать развёртку PNG", "Download PNG texture"], ["Войти и продолжить", "Sign in and continue"],
    ["Ссылка для импортёра TTS", "TTS importer link"], ["Скачать объект TTS", "Download TTS object"], ["Открыть текстуру", "Open texture"],
    ["Локальная ссылка работает на этом компьютере, пока запущен компаньон.", "Local links work on this computer while Companion is running."],
    ["Как импортировать кубик", "How to import the die"], ["Создай ссылку и скопируй её.", "Create a link and copy it."],
    ["На блоке KT Studio Importer нажми IMPORT TEAM и вставь ссылку кубика — этот импортёр уже поддерживает новый набор.", "Click IMPORT TEAM on the KT Studio Importer block and paste the die link. Your existing importer supports this pack."],
    ["Нажми PLACE на появившемся мешке. Кубики можно бросать клавишей R.", "Click PLACE on the new bag. Roll dice with the R key."],
    ["Если импортёра ещё нет, скачай его объект и положи файл в Documents/My Games/Tabletop Simulator/Saves/Saved Objects. Затем открой Objects → Saved Objects в TTS.", "If you do not have the importer yet, download its object into Documents/My Games/Tabletop Simulator/Saves/Saved Objects. Then open Objects → Saved Objects in TTS."],
    ["Скачать импортёр TTS", "Download TTS importer"],
    ["«Скачать объект TTS» — такой же прямой импорт через Saved Objects. PNG можно импортировать вручную через Objects → Components → Custom → Custom Dice, выбрав D6.", "Download TTS object uses the same direct Saved Objects import. You can also import the PNG manually via Objects → Components → Custom → Custom Dice, choosing D6."],
    ["Мои сохранённые кубики", "My saved dice"], ["Загружаю кубики…", "Loading dice…"], ["Сохранённых кубиков пока нет.", "No saved dice yet."],
    ["Логотип загружен.", "Logo loaded."], ["Загружаю команды…", "Loading teams…"],
    ["Опубликованных команд не найдено. Можно загрузить свой логотип.", "No published teams found. You can upload your own logo."],
    ["Загружаю логотип команды…", "Loading team logo…"], ["Собираю кубик…", "Building die…"],
    ["Кубик готов. Вставь ссылку в KT Studio Importer.", "Die ready. Paste the link into KT Studio Importer."],
    ["Предыдущий дизайн сохранён в списке кубиков. Для текущих правок создай новую ссылку.", "The previous design is saved in your dice list. Create a new link for your current edits."],
    ["Ссылка скопирована.", "Link copied."], ["Нажми Ctrl+C, чтобы скопировать выделенную ссылку.", "Press Ctrl+C to copy the selected link."],
    ["Свойства жетона в TTS", "Token properties in TTS"],
    ["Аура расстояния — без прикрепления", "Range aura — no attachment"],
    ["Прикрепление к модели", "Attach to a model"],
    ["Прикрепление к модели со счётчиком", "Attach to a model with a counter"],
    ["Жетон остаётся на поле, показывает ауру и не прикрепляется к моделям.", "The token stays on the battlefield, displays an aura and does not attach to models."],
    ["Жетон прикрепляется к модели с Kill Team UI. Каждая следующая копия этого жетона увеличивает его счётчик.", "The token attaches to a Kill Team UI model. Each additional copy of this token increases its counter."],
    ["Жетон прикрепляется к модели с Kill Team UI как эффект без счётчика.", "The token attaches to a Kill Team UI model as an effect without a counter."],
    ["Дистанция маркера, дюймы", "Marker range, inches"],
    ["Дистанция маркера должна быть от 0 до 12 дюймов", "Marker range must be between 0 and 12 inches"],
    ["Кольцо отсчитывает дистанцию от края круглого жетона. В TTS наведите курсор и нажмите цифру; 0 скрывает кольцо. Дробную дистанцию можно вернуть через ПКМ → Default range.", "Range is measured from the edge of a round token. In TTS, hover and type a number; 0 hides the ring. Restore a fractional range via right-click → Default range."],
    ["Цвет жетона", "Token color"], ["Проверьте цвет жетона", "Check the token color"],
    ["Цвет текста и символа", "Text and symbol color"], ["Автоцвет текста", "Automatic text color"],
    ["Проверьте цвет текста жетона", "Check the token text color"], ["Проверьте показ дистанции жетона", "Check the token range setting"],
    ["Маркер — без прикрепления", "Marker — no attachment"],
    ["Жетон остаётся на поле и не прикрепляется к моделям.", "The token stays on the battlefield and does not attach to models."],
    ["Показывать дистанцию в TTS", "Enable range display in TTS"],
    ["Наведите курсор на жетон в TTS и нажмите 1, 2, 3… для дистанции в дюймах. 0 скрывает кольцо. Дистанция отсчитывается от края жетона; при появлении жетона кольцо скрыто.", "Hover over the token in TTS and type 1, 2, 3… to select a range in inches. 0 hides the ring. Range is measured from the token edge; the ring starts hidden."],
    ["Изменить цвет логотипа", "Tint logo"], ["Цвет логотипа", "Logo color"],
    ["Проверьте цвет логотипа кубика", "Check the dice logo color"],
    ["Сбросить оформление", "Reset to defaults"],
    ["Вернёт стандартные цвета, размеры и обозначения. Название и выбранный логотип сохранятся.", "Restores default colors, sizes and markings. Keeps the name and selected logo."],
    ["Символ в центре", "Central symbol"],
    ["PNG, JPG или WebP · до 10 МБ. Картинка заменяет только символ в центре. Форма, цвет и размер жетона сохраняются.", "PNG, JPG or WebP · up to 10 MB. The image replaces only the central symbol. Token shape, colour and size stay the same."],
    ["Карты и жетоны по одной ссылке", "Cards and tokens from one link"],
    ["Создайте снимок команды для TTS: колода карточек и мешочки с отдельными жетонами. Набор будет доступен каждому, у кого есть ссылка. Черновик не появится в библиотеке.", "Create a team snapshot for TTS: a card deck and bags of individual tokens. Anyone with the link can access the pack. Your draft will not appear in the library."],
    ["Ссылка сохраняет текущую версию. После правок создайте новую; старые наборы останутся прежними. Удаление команды удаляет и её ссылки TTS.", "Each link preserves the current version. Create a new link after editing; older packs stay unchanged. Deleting a team also deletes its TTS links."],
    ["Локальная копия: ссылка работает в TTS на этом компьютере. Для игры с друзьями создайте ссылку на развёрнутом сайте.", "Local preview: the link works in TTS on this computer. For multiplayer, create the link on the deployed website."],
    ["Создать ссылку для TTS", "Create TTS link"], ["Ссылка на набор", "Pack link"], ["Копировать ссылку", "Copy link"], ["Удалить ссылку", "Delete link"],
    ["Как установить импортёр — один раз", "Install the importer once"],
    ["В TTS создайте обычный блок через Objects → Components → Blocks.", "In TTS, create a block via Objects → Components → Blocks."],
    ["Нажмите «Копировать код импортёра» ниже.", "Click Copy importer code below."],
    ["На блоке выберите ПКМ → Scripting → Scripting Editor. Вставьте код в скрипт этого блока и нажмите Save & Play.", "Right-click the block → Scripting → Scripting Editor. Paste the code into this block's script and click Save & Play."],
    ["На блоке появится кнопка IMPORT TEAM. Нажмите её и вставьте ссылку на набор.", "Click the block's IMPORT TEAM button and paste your pack link."],
    ["На мешочке команды нажмите PLACE. В мешочке Tokens ещё раз нажмите PLACE, затем вытаскивайте копии из нужных мешочков. PACK собирает выложенные мешочки обратно.", "Click PLACE on the team bag, then PLACE on the Tokens bag. Drag copies from the token bags. PACK collects the bags it placed."],
    ["Копировать код импортёра", "Copy importer code"], ["Код импортёра TTS", "TTS importer code"],
    ["Сохраните блок через ПКМ → Save Object. На другом столе он будет доступен в Objects → Saved Objects.", "Right-click the block → Save Object. Reuse it on other tables via Objects → Saved Objects."],
    ["Скачать готовый объект импортёра", "Download ready-to-use importer object"],
    ["Альтернативная установка: поместите этот файл в Documents/My Games/Tabletop Simulator/Saves/Saved Objects и откройте его через Objects → Saved Objects.", "Alternative installation: place the file in Documents/My Games/Tabletop Simulator/Saves/Saved Objects, then open it via Objects → Saved Objects."],
    ["Мои ссылки на эту команду", "My links for this team"], ["Скачать изображения колоды для ручного импорта", "Download deck images for manual import"],
    ["Для этой команды пока нет ссылок.", "No links for this team yet."], ["Войдите в аккаунт, чтобы создавать ссылки.", "Sign in to create links."], ["Загружаю ссылки…", "Loading links…"],
    ["Загружаю набор на сервер…", "Uploading pack…"], ["Набор готов. Скопируйте ссылку и вставьте её в KT Studio Importer.", "Pack ready. Copy the link and paste it into KT Studio Importer."],
    ["Удалить ссылку TTS? Набор и его изображения больше не будут доступны по этой ссылке.", "Delete TTS link? The pack and its images will no longer be available at this link."],
    ["Ссылка удалена.", "Link deleted."], ["Скопировано.", "Copied."], ["Выделено для копирования: нажмите Ctrl+C.", "Selected for copying: press Ctrl+C."],
    ["Не удалось загрузить импортёр.", "Could not load the importer."],
    ["Код импортёра скопирован. Вставьте его в скрипт объекта TTS.", "Importer code copied. Paste it into the TTS object's script."],
    ["Нажмите Ctrl+C, чтобы скопировать выделенный код импортёра.", "Press Ctrl+C to copy the selected importer code."],
    ["Сервер экспорта недоступен. Повторите попытку.", "Export server unavailable. Please try again."], ["Не удалось загрузить набор TTS.", "Could not load the TTS pack."],
    ["Диаметр круга, мм", "Circle diameter, mm"], ["Поведение в TTS", "TTS behavior"],
    ["Маркер на поле", "Battlefield marker"], ["Эффект оперативника", "Operative effect"], ["Маркер и эффект", "Marker and effect"],
    ["Суммировать одинаковые эффекты", "Stack identical effects"],
    ["Эффекты прикрепляются к моделям с Kill Team UI. Маркеры остаются на столе. Каждое значение экспортируется отдельным жетоном.", "Effects attach to models using Kill Team UI. Markers stay on the table. Each value exports as a separate token."],
    ["В наборе TTS может быть до 690 карт и до 300 жетонов.", "A TTS pack supports up to 690 cards and 300 token types."],
    ["Набор TTS больше 64 МБ. Уменьшите изображения.", "TTS pack exceeds 64 MB. Reduce the image sizes."],
    ["Удалите ненужные ссылки TTS перед созданием нового набора (до 20 версий команды и 512 МБ на аккаунт).", "Delete unused TTS links before creating a new pack (up to 20 versions per team and 512 MB per account)."],
    ["Подтвердите действие", "Confirm action"], ["Вы уверены?", "Are you sure?"],
    ["Это действие нельзя отменить.", "This action cannot be undone."],
    ["Продолжить", "Continue"], ["Да, заменить", "Yes, replace"], ["Да, удалить", "Yes, delete"],
    ["Турнирная система", "Tournament system"], ["Калькулятор инициативы", "Initiative Calculator"],
    ["Трекер активаций", "Activation Tracker"], ["КТ Студия", "KT Studio"],
    ["На главную KT Companion", "KT Companion home"], ["Войти", "Sign in"], ["Выйти", "Sign out"],
    ["Выберите инструмент", "Choose a tool"], ["Открыть →", "Open →"],
    ["Турниры, паринги, результаты матчей и рейтинг игроков.", "Tournaments, pairings, match results and player rankings."],
    ["Расчёт инициативы с Re-roll, модификаторами и способностями команд.", "Calculate initiative with re-rolls, modifiers and team abilities."],
    ["Порядок активаций в фазе Firefight, окна Counteract и наглядный трек ходов.", "Firefight activation order, counteract windows and a visual turn tracker."],
    ["Создавайте команды и карточки, сохраняйте черновики и публикуйте их в библиотеке.", "Create teams and cards, save drafts and publish them in the library."],
    ["Создайте карту с нуля или откройте расстановку из атласа. Разместите террейн, зоны высадки и маркеры целей.", "Build a map from scratch or open a layout from the atlas. Place terrain, drop zones and objective markers."],
    ["Ответы GW и сообщества, поиск по командам и Code of Conduct.", "GW and community rulings, team search and the Code of Conduct."],
    ["Инструменты для Warhammer Kill Team: инициатива, активации, турниры и создание собственных команд. Проект сообщества", "Tools for Warhammer Kill Team: initiative, activations, tournaments and custom teams. A community project by"],
    ["Инструменты для Warhammer Kill Team: инициатива, активации, турниры, создание собственных команд и FAQ. Проект сообщества", "Tools for Warhammer Kill Team: initiative, activations, tournaments, custom teams and FAQ. A community project by"],
    ["Поддержать проект", "Support the project"], ["Наш Telegram", "Our Telegram"], ["Поддержать на Boosty", "Support on Boosty"],
    ["Новости, анонсы стримов и обсуждения Kill Team.", "News, stream announcements and Kill Team discussions."],
    ["Эксклюзивные материалы и поддержка канала.", "Exclusive content and support for the channel."],
    ["Следите за новостями, обсуждайте Kill Team и помогайте развивать Thundergrounds TV.", "Follow the news, discuss Kill Team and help develop Thundergrounds TV."],
    ["Как это работает", "How it works"], ["Журнал расчёта", "Calculation log"],
    ["Трекер активаций Kill Team", "Kill Team activation tracker"], ["Порядок активаций", "Activation order"], ["Условные обозначения", "Legend"],
    ["Карты игроков", "Player Cards"], ["Игрок 1", "Player 1"], ["Игрок 2", "Player 2"], ["Re-roll", "Re-roll"],
    ["Способности", "Abilities"], ["Победа при ничьей", "Win Ties"], ["Число симуляций", "Simulation Count"],
    ["Рассчитать", "Calculate"], ["Результат", "Result"], ["Скачать журнал", "Download log.txt"],
    ["Выполните расчёт, чтобы увидеть шансы игроков.", "Run the simulation to see each player's win chance."],
    ["Здесь появится журнал расчёта.", "The log will appear here."],
    ["Симуляция бросков инициативы с картами Re-roll, модификаторами +1/−1, +2/−2, +3/−3 и способностями команд. Способности применяются до Re-roll картой. Значение +1d3 известно до решения о Re-roll; результаты Re-roll картой открываются после решений обоих игроков.", "Simulates initiative rolls with Re-roll cards, +1/-1, +2/-2, +3/-3 modifiers, and team abilities. Abilities are applied before Re-roll; +1d3 is revealed before card Re-roll decisions, and card Re-roll results are not known before both players decide."],
    ["Настройки", "Settings"], ["Мои активации", "My activations"], ["Активации соперника", "Opponent activations"],
    ["Кто ходит первым", "Who goes first"], ["Я", "Me"], ["Соперник", "Opponent"],
    ["шагов в треке", "steps in track"], ["окон Counteract", "counteract windows"], ["первая активация", "first activation"],
    ["Моя активация", "My activation"], ["Активация соперника", "Opponent activation"], ["Counteract", "Counteract"],
    ["Укажите число активаций у себя и соперника и кто владеет инициативой. Трекер строит порядок фазы Firefight: стороны чередуются, а когда у одной заканчиваются оперативники со статусом Ready, появляются окна Counteract.", "Enter your activations, your opponent's activations, and who has initiative. The tracker builds the Firefight phase order: activations alternate, and once one side runs out, counteract windows appear."],
    ["Counteract показано отдельным шагом стороны, у которой не осталось оперативников со статусом Ready. Оно необязательно и доступно оперативнику со статусом Expended и Order Engage один раз за Turning Point.", "Counteract is shown as a separate step for the side that has no ready operatives left. In-game it is optional and only available to an expended operative with an Engage order, once per turning point."],
    ["Редактор", "Editor"], ["Мои команды", "My teams"], ["Библиотека", "Library"], ["Библиотека команд", "Team library"],
    ["Статус команды", "Team status"], ["Действия с командой", "Team actions"],
    ["Ссылка на плейтест", "Playtest link"], ["Плейтест", "Playtest"],
    ["Сохранённая публикация", "Saved publication"], ["Ссылка скопирована.", "Link copied."],
    ["Авторская команда Kill Team", "Custom Kill Team"],
    ["Управляйте черновиками, публикациями и ссылками на плейтесты.", "Manage drafts, publications and playtest links."],
    ["На конкурс", "Contest entry"], ["Публикация команды", "Publish team"],
    ["Опубликовать", "Publish"], ["Публикую…", "Publishing…"], ["Обновить публикацию", "Update publication"],
    ["Сохранить команду", "Save team"], ["Сохраняю…", "Saving…"], ["Экспорт", "Export"],
    ["Сохранить ростер в .rosz", "Export roster (.rosz)"], ["Скачать ростер команды (.rosz)", "Download team roster (.rosz)"],
    ["↓ PDF для печати", "↓ Print PDF"], ["+ Создать команду", "+ Create team"], ["Создать команду", "Create team"],
    ["+ Карточка", "+ Card"], ["+ Страница", "+ Page"], ["Показать карточку", "Show card"], ["Редактировать карточку", "Edit card"],
    ["Перетащите, чтобы изменить порядок. С клавиатуры: Alt + ↑ / ↓.", "Drag to reorder. Keyboard: Alt + ↑ / ↓."],
    ["Показать страницу", "Show page"], ["Редактировать страницу", "Edit page"], ["КОЛОДА КОМАНДЫ", "TEAM DECK"],
    ["Состав киллтима", "Kill team selection"], ["Правила команды", "Team rules"], ["Оперативники", "Operatives"],
    ["Картинки и лор", "Images and lore"], ["Проект и исходники", "Project and sources"], ["КАРТОЧКА В ПЕЧАТИ", "PRINT PREVIEW"],
    ["Жетоны и маркеры", "Tokens and markers"], ["КАРТОЧКА ЖЕТОНОВ", "TOKEN GUIDE"], ["ЖЕТОНЫ", "TOKENS"], ["+ Жетон", "+ Token"],
    ["Раскладка", "Layout"], ["2 колонки", "2 columns"], ["3 колонки", "3 columns"], ["Список", "List"],
    ["Кегль подписей, пт", "Caption size, pt"], ["Размер остальных изображений, мм", "Other image size, mm"], ["Фоновый знак команды", "Team watermark"],
    ["Подпись", "Caption"], ["Форма", "Shape"], ["Круг", "Circle"], ["Трапеция", "Trapezoid"], ["Ромб", "Diamond"], ["Восьмиугольник", "Octagon"], ["Своя картинка", "Custom image"],
    ["Диаметр круга при печати, мм", "Printed circle diameter, mm"], ["По умолчанию 20 мм. Можно увеличить до 60 мм.", "Default: 20 mm. Increase up to 60 mm."],
    ["Символ", "Symbol"], ["Череп", "Skull"], ["Молния", "Bolt"], ["Щит", "Shield"], ["Прицел", "Target"], ["Капля", "Drop"], ["Клинки", "Blades"], ["Звезда", "Star"], ["Сигнал", "Signal"], ["Без символа", "No symbol"], ["Свой символ", "Custom symbol"],
    ["Размер символа", "Symbol size"], ["Загрузить символ в центр", "Upload central symbol"], ["Удалить свой символ", "Remove custom symbol"],
    ["Значения через запятую", "Comma-separated values"], ["Значения заменяют символ. Оставьте пустым, чтобы показать символ.", "Values replace the symbol. Leave empty to show the symbol."],
    ["На всю ширину карточки", "Full card width"], ["Загрузить картинку жетона", "Upload token image"], ["Удалить картинку жетона", "Remove token image"],
    ["Дублировать жетон", "Duplicate token"], ["Удалить жетон", "Delete token"], ["Жетон выше", "Move token up"], ["Жетон ниже", "Move token down"], ["↓ PDF карточки жетонов", "↓ Token guide PDF"],
    ["PNG, JPG или WebP · до 10 МБ. Пропорции и прозрачность сохраняются.", "PNG, JPG or WebP · up to 10 MB. Aspect ratio and transparency are preserved."],
    ["Название команды и акцент берутся из проекта. Круги сохраняют заданный диаметр; крупные жетоны переносятся без уменьшения. Печатайте PDF в масштабе 100%, без подгонки.", "Team name and accent come from the project. Circles keep their diameter; larger tokens wrap without shrinking. Print the PDF at 100%, without fitting to page."],
    ["Карточки жетонов для PDF и TTS. Круги по умолчанию 20 мм; размеры сохраняются при печати PDF в масштабе 100%.", "Token guides for PDF and TTS. Circles default to 20 mm; print the PDF at 100% to preserve their size."],
    ["Нажмите на жетон, чтобы изменить его. PDF: масштаб 100%, без подгонки; диаметр круга сохраняется.", "Click a token to edit it. PDF: print at 100%, without fitting to page, to preserve the circle diameter."],
    ["+ Референсы моделей", "+ Model references"], ["Референсы моделей", "Model references"], ["СТРАНИЦА РЕФЕРЕНСОВ", "MODEL REFERENCE SHEET"], ["МОДЕЛИ", "MODELS"],
    ["Название модели", "Model name"], ["Подпись оружия", "Weapon label"], ["+ Подпись оружия", "+ Weapon label"], ["Выноска", "Callout"],
    ["Сверху", "Top"], ["Снизу", "Bottom"], ["Текст по краю", "Text alignment"], ["Слева", "Left"], ["Справа", "Right"],
    ["Указать на модели", "Point to weapon"], ["Отменить выбор точки", "Cancel placement"], ["Удалить выноску", "Remove callout"],
    ["Точка X, %", "Target X, %"], ["Точка Y, %", "Target Y, %"], ["Заменить фото", "Replace photo"], ["Копировать модель", "Duplicate model"], ["Удалить модель", "Remove model"],
    ["Модель выше", "Move model up"], ["Модель ниже", "Move model down"], ["Из оперативника", "From an operative"], ["Выберите оперативника с фото", "Select an operative with a photo"],
    ["Добавить из оперативника", "Add from operative"], ["+ Загрузить фото моделей", "+ Upload model photos"],
    ["Сетка 3 × 2 на листе A4. Каждые следующие шесть моделей переходят на новый лист. До четырёх подписей оружия на модель.", "A 3 × 2 grid on A4. Every six models start a new sheet. Up to four weapon callouts per model."],
    ["Копируются фото, название и до четырёх названий оружия. Референс редактируется отдельно от датакарты.", "Copies the photo, name and up to four weapon names. The reference is edited independently of the datacard."],
    ["Нажмите на оружие на картинке выше.", "Click the weapon in the picture above."],
    ["Выберите «Указать на модели» у подписи и нажмите на оружие. Точку также можно задать в процентах.", "Choose ‘Point to weapon’ next to a label, then click the weapon. You can also enter the target coordinates as percentages."],
    ["Лор, фотографии и референсы моделей с подписями оружия. Отдельные страницы A4 после карточек в PDF.", "Lore, photos and model references with weapon callouts. Separate A4 sheets after the cards in the PDF."],
    ["Карточки для печати", "Printable cards"], ["ШАБЛОН BLADES OF KHAINE", "BLADES OF KHAINE TEMPLATE"],
    ["Гостевой режим · войдите, чтобы сохранить или опубликовать команду", "Guest mode · sign in to save or publish a team"],
    ["Гостевые правки · войдите для сохранения в аккаунте", "Guest edits · sign in to save to your account"],
    ["Сохраняю в аккаунт…", "Saving to your account…"], ["Есть правки · сохраняю автоматически", "Unsaved changes · saving automatically"],
    ["Первое изменение создаст черновик в аккаунте", "Your first edit creates an account draft"],
    ["Подключаю хранилище аккаунта…", "Connecting to account storage…"], ["Подключаю хранилище…", "Connecting to storage…"],
    ["Правки ещё не сохранены в аккаунте · повторите попытку", "Changes are not saved to your account yet · try again"],
    ["Повторить", "Retry"], ["Открываем Студию…", "Opening Studio…"], ["Открываю проект…", "Opening project…"],
    ["СОСТАВ КИЛЛТИМА", "KILL TEAM SELECTION"], ["Название карточки", "Card name"], ["АРХЕТИПЫ", "ARCHETYPES"], ["ВВЕДЕНИЕ", "INTRODUCTION"],
    ["Архетип 1", "Archetype 1"], ["Архетип 2", "Archetype 2"], ["Архетип 3", "Archetype 3"], ["Архетип 4", "Archetype 4"],
    ["Пусто", "Empty"], ["Создать кастом", "Create custom"], ["Кастомный архетип", "Custom archetype"],
    ["Выберите стандартный архетип или создайте кастомный. Пустые поля не печатаются.", "Choose a standard archetype or create a custom one. Empty fields are not printed."],
    ["Группы выбора, варианты вооружения и общие ограничения — в формате оригинальной карточки состава.", "Selection groups, weapon options and restrictions in the original selection card format."],
    ["Четыре карточки Equipment. Оружие и правила редактируются внутри каждой карточки.", "Four equipment cards. Edit weapons and rules inside each card."],
    ["Четыре карточки Firefight Ploys.", "Four Firefight Ploys cards."], ["Четыре карточки Strategic Ploys.", "Four Strategic Ploys cards."],
    ["Любое число карточек правил фракции. Состав находится в отдельной вкладке.", "Any number of faction rule cards. Team selection has its own tab."],
    ["Диорамы, история команды, сборка миниатюр и примеры покраса. Отдельные страницы A4 после карточек в PDF.", "Dioramas, team lore, model assembly and paint examples. Separate A4 pages after the cards in the PDF."],
    ["Название", "Name"], ["Текст", "Text"], ["Тип", "Type"], ["Дальнобойное", "Ranged"], ["Ближний бой", "Melee"],
    ["Кегль имени, пт", "Name size, pt"], ["По умолчанию — 14 пт. Крупное имя в две строки увеличивает шапку.", "Default: 14 pt. A large two-line name makes the header taller."],
    ["Правила оружия", "Weapon rules"], ["Группа режимов", "Mode group"], ["Режим", "Mode"], ["Стоимость, AP", "Cost, AP"],
    ["Число оперативников", "Operative count"], ["Формулировка после числа", "Text after count"], ["Строка списка", "List entry"],
    ["Вложенные варианты — по одному на строку", "Nested options — one per line"], ["Связанная карточка оперативника", "Linked operative card"],
    ["Без ссылки", "No link"], ["Удалить строку", "Remove row"], ["+ Пункт в список", "+ List item"], ["Удалить группу", "Remove group"],
    ["+ Группа выбора", "+ Selection group"], ["Удалить из карточки", "Remove from card"], ["+ Профиль оружия", "+ Weapon profile"],
    ["+ Способность", "+ Ability"], ["+ Действие", "+ Action"], ["КАРТИНКА", "IMAGE"], ["Добавить картинку", "Add image"],
    ["Заменить картинку", "Replace image"], ["Удалить картинку", "Remove image"], ["Выбрать область", "Crop image"], ["Изменить область", "Adjust crop"],
    ["PNG, JPG или WebP · до 10 МБ.", "PNG, JPG or WebP · up to 10 MB."], ["Сохраняется в проекте, PDF и TTS.", "Saved in the project, PDF and TTS."],
    ["Портрет заполняет шапку по ширине; лишнее снизу обрезается. Кнопка «Выбрать область» задаёт нужный фрагмент. Исходник сохраняется.", "The portrait fills the header width, cropping the bottom. Use Choose area to adjust the framing. The original image is preserved."],
    ["Картинка появится после текста правила. Если места не хватит, она перейдёт на следующую сторону.", "The image appears after the rule text and continues on the next side if needed."],
    ["Ж", "B"], ["К", "I"], ["Оранжевый", "Orange"], ["Кегль, пт", "Size, pt"], ["Сброс", "Clear"],
    ["Список", "List"], ["Маркированный список", "Bulleted list"], ["Добавить или убрать маркированный список", "Toggle bulleted list"],
    ["Кнопка «Список» добавляет или убирает оранжевые маркеры у выделенных строк. Enter добавляет пункт; Enter в пустом пункте завершает список.", "The List button adds or removes orange bullets on selected lines. Enter adds an item; Enter on an empty item ends the list."],
    ["Как форматировать текст", "Text formatting help"], ["Размер шрифта в пунктах", "Font size in points"],
    ["Можно писать вручную:", "You can type formatting manually:"], ["Размер — от 6 до 24 пт. Для обычной звёздочки используйте", "Size: 6 to 24 pt. For a literal asterisk, use"],
    ["Загрузить проект", "Import project"], ["Скачать проект", "Download project"], ["Скачать исходные данные", "Download source data"],
    ["Вернуть тестовую команду", "Restore example team"], ["Пустая команда", "Empty team"], ["Добавьте состав, правила и карточки с нуля.", "Build your selection, rules and cards from scratch."],
    ["Дублировать карточку", "Duplicate card"], ["Дублировать состав", "Duplicate selection"], ["Дублировать страницу", "Duplicate page"],
    ["Удалить карточку", "Delete card"], ["Удалить состав", "Delete selection"], ["Удалить страницу", "Delete page"],
    ["Удалить изображение", "Delete image"], ["Удалить логотип", "Delete logo"], ["Удалить вариант", "Remove option"],
    ["Очистить место", "Clear slot"], ["Выберите предмет", "Choose an item"], ["Заполнить эту карточку", "Fill this card"],
    ["Заменить", "Replace"], ["Добавьте первую карточку.", "Add your first card."], ["Отмена", "Cancel"], ["Применить", "Apply"],
    ["Переименовать", "Rename"], ["Удалить", "Delete"], ["Да, удалить", "Yes, delete"], ["Подождите…", "Please wait…"],
    ["Продолжить редактирование", "Continue editing"], ["Смотреть команду", "View team"], ["ЧЕРНОВИК", "DRAFT"], ["ОПУБЛИКОВАНО", "PUBLISHED"],
    ["Загружаю команды…", "Loading teams…"], ["Поиск по названию и описанию", "Search by name and description"], ["Найти команду…", "Find a team…"],
    ["Все команды, опубликованные на сайте. Откройте команду, чтобы посмотреть состав, правила и карточки.", "All teams published on the site. Open a team to view its selection, rules and cards."],
    ["Пока никто не опубликовал команду. Ваша может стать первой.", "No teams have been published yet. Yours could be the first."],
    ["Пока нет черновиков. Создайте пустую команду и начните её заполнять — сохранение включится автоматически.", "No drafts yet. Create a team and start editing — your changes save automatically."],
    ["Хранилище недоступно. Показываю ранее загруженный список черновиков.", "Storage is unavailable. Showing previously loaded drafts."],
    ["В этом разделе нет карточек.", "There are no cards in this section."], ["← Назад", "← Previous"], ["Дальше →", "Next →"],
    ["КОМАНДА ИЗ БИБЛИОТЕКИ", "LIBRARY TEAM"], ["Доступен только вам", "Only visible to you"],
    ["Оперативники и выбранное оружие", "Operatives and selected weapons"], ["Оружие, способности и действия этой карточки", "Weapons, abilities and actions on this card"],
    ["После вставки оружие и правила редактируются прямо здесь.", "After insertion, edit the weapons and rules here."],
    ["Расстояния в дюймах, например 6″. При вставке старые символы переводятся автоматически.", "Distances are in inches, such as 6″. Legacy symbols are converted when pasted."],
    ["Расстояния указаны в дюймах. Условия выбора редактируются на карточке состава.", "Distances are in inches. Edit selection conditions on the team selection card."],
    ["Это полный ростер для выбора моделей перед игрой. Правила выбора боевой команды остаются на карточке состава.", "This is the full roster for choosing models before a game. Team selection rules remain on the selection card."],
    ["↑ Раньше в PDF", "↑ Earlier in PDF"], ["↓ Позже в PDF", "↓ Later in PDF"], ["↓ PDF карточки состава", "↓ Selection card PDF"], ["↓ PDF раздела", "↓ Section PDF"],
    ["Текст продолжается на следующей стороне. Все стороны войдут в PDF.", "Text continues on the next side. All sides are included in the PDF."],
    ["Четыре стороны на листе · метки реза", "Four sides per sheet · crop marks"],
    ["ЭКСПОРТ КОЛОДЫ", "DECK EXPORT"], ["Собрать ZIP с картами", "Build card ZIP"], ["↓ Скачать ZIP", "↓ Download ZIP"],
    ["Все карты команды в одной колоде: PNG лиц и PNG оборотов. Продолжения правил находятся на оборотах.", "All team cards in one deck: a face PNG and a back PNG. Rule continuations are on the backs."],
    ["В TTS один лист вмещает до 69 карт. Набор разделён только по этому лимиту: импортируйте каждую пару PNG и сложите колоды вместе на столе.", "TTS supports up to 69 cards per sheet. Larger sets split only at this limit: import each PNG pair, then stack the decks together on the table."],
    ["Как загрузить колоду", "How to import the deck"],
    ["Распакуйте ZIP. В TTS откройте Objects → Components → Custom → Deck.", "Extract the ZIP. In TTS, open Objects → Components → Custom → Deck."],
    ["Выберите PNG лиц в Face, PNG оборотов в Back. Для игры с друзьями выберите Cloud при загрузке обоих изображений.", "Choose the face PNG in Face and the back PNG in Back. To play with friends, choose Cloud when uploading both images."],
    ["Выставьте параметры ниже и нажмите Import.", "Set the values below and click Import."],
    ["Оперативники повёрнуты на 90°, чтобы поместиться в ту же колоду без искажения. На столе поверните их для чтения.", "Operatives are rotated 90° to fit the same deck without distortion. Rotate them on the table to read them."],
    ["Для колоды TTS принимает изображения PNG/JPG, а не многостраничный PDF.", "TTS decks use PNG/JPG images, not multipage PDFs."],
    ["Подготавливаю изображения и шрифты…", "Preparing images and fonts…"],
    ["Область картинки оперативника", "Operative image crop"], ["Всё изображение", "Entire image"], ["Выбранный фрагмент", "Selected area"],
    ["Масштаб фрагмента", "Crop zoom"], ["Уменьшить масштаб", "Zoom out"], ["Увеличить масштаб", "Zoom in"],
    ["Сдвиг по вертикали", "Vertical offset"], ["Поднять портрет", "Move portrait up"], ["Опустить портрет", "Move portrait down"], ["Сбросить сдвиг", "Reset offset"],
    ["Портрет на карточке", "Portrait on the card"], ["Предпросмотр портрета в шапке карточки", "Portrait preview in the card header"],
    ["Поднимите портрет кнопкой ↑ или сдвиньте ползунок влево, чтобы убрать пустое место над моделью. Здесь показана видимая часть шапки.", "Use ↑ or move the slider left to remove empty space above the model. This preview shows the visible header area."],
    ["Выделите область на картинке. Рамку можно двигать и менять за углы. Ползунок и колесо мыши меняют масштаб фрагмента. Исходное изображение сохранится.", "Select an image area. Move the frame or resize its corners. Use the slider or mouse wheel to zoom the crop. The original image is preserved."],
    ["Загружаю картинку…", "Loading image…"], ["Выделите область на картинке. Рамку можно двигать и менять за углы. Исходное изображение сохранится.", "Select an image area. Move the frame or resize its corners. The original image is preserved."],
    ["На карточку попадёт только эта область, с сохранением пропорций.", "Only this area appears on the card, keeping its proportions."],
    ["Имя", "Name"], ["Пароль", "Password"], ["Повторите пароль", "Repeat password"], ["Регистрация", "Register"], ["Вход", "Sign in"],
    ["Создать аккаунт", "Create account"], ["Войдите, чтобы открыть свои команды.", "Sign in to open your teams."],
    ["Войдите, чтобы опубликовать команду.", "Sign in to publish your team."], ["Войдите, чтобы сохранить команду.", "Sign in to save your team."],
    ["Войдите в свой аккаунт KT Companion.", "Sign in to your KT Companion account."],
    ["Команда сохранена в вашем аккаунте.", "Team saved to your account."], ["Вход выполнен. Ваши правки перенесены в аккаунт.", "Signed in. Your edits were transferred to your account."],
    ["Здесь появится страница вашего альбома", "Your album page will appear here"],
    ["Соберите альбом команды: панорамные фото, историю, инструкции по сборке и примеры покраса.", "Build a team album with panoramic photos, lore, assembly instructions and paint examples."],
    ["Можно выбрать несколько файлов. PNG, JPG или WebP, до 10 МБ каждый. Изображения сохраняют пропорции и целиком помещаются на странице.", "Choose one or more PNG, JPG or WebP files, up to 10 MB each. Images retain their proportions and fit on the page."],
    ["A4, по четыре стороны на листе, метки реза. Правила: 70 × 121 мм. Оперативники: 121 × 70 мм.", "A4, four sides per sheet, with crop marks. Rules: 70 × 121 mm. Operatives: 121 × 70 mm."],
    ["Strategic Ploys", "Strategic Ploys"], ["Firefight Ploys", "Firefight Ploys"], ["Equipment", "Equipment"],
    ["Общие ограничения", "General restrictions"], ["Ограничения состава и сноски", "Selection restrictions and footnotes"],
    ["Пояснения к терминам", "Term definitions"], ["Дополнительный текст", "Additional text"], ["Вводный текст", "Introduction"],
    ["Художественный текст", "Flavor text"], ["Оружие", "Weapons"], ["Действия", "Actions"], ["Карточка", "Card"],
    ["Карточки", "Cards"], ["Подзаголовок", "Subtitle"], ["Текст карточки", "Card text"], ["Правило", "Rule"],
    ["Стоимость (если есть)", "Cost (optional)"], ["Выбрать из исходника", "Choose from source"], ["Ограничения", "Restrictions"],
    ["Кто может взять", "Eligible operatives"], ["Один на команду", "One per team"], ["Разрешено Nob Basha", "Available to Nob Basha"],
    ["Профиль", "Profile"], ["Ключевые слова через запятую", "Keywords, separated by commas"], ["Расположение правил", "Rules layout"],
    ["Размер базы (мм)", "Base size (mm)"], ["Печатается в правом нижнем углу датакарты. Оставьте пустым, чтобы скрыть.", "Printed in the bottom-right corner of the datacard. Leave blank to hide."],
    ["На всю ширину", "Full width"], ["В две колонки", "Two columns"],
    ["Комплектации", "Loadouts"], ["+ Вариант", "+ Loadout"], ["Логотип команды", "Team logo"],
    ["Загрузить логотип", "Upload logo"], ["Заменить логотип", "Replace logo"], ["Выбрать логотип команды", "Choose team logo"],
    ["Свободная карточка", "Custom card"], ["Страница в печати", "Page preview"], ["Страница A4", "A4 page"],
    ["Команда", "Team"], ["Версия", "Version"], ["Печать", "Print"], ["Акцент", "Accent"],
    ["Примечание о стоимости Ploys", "Ploy cost note"], ["Исходные материалы", "Source materials"], ["Перенос проекта", "Project transfer"],
    ["Ростер для TTS / Data Team", "Roster for TTS / Data Team"], ["Ростер .rosz · KT 2024", "Roster .rosz · KT 2024"],
    ["Исходные материалы команды", "Team source materials"], ["В архиве сохранены исходные данные команды.", "The archive contains the original team data."],
    ["Загрузите файл в", "Upload the file to"], [", затем вставьте полученный код в", ", then paste the resulting code into"],
    ["Та же карточка будет напечатана в PDF.", "The same card is included in the PDF."], ["Отдельные страницы после карточек", "Separate pages after the cards"],
    ["Нажмите «+ Страница», добавьте текст и загрузите изображения.", "Click “+ Page”, add text and upload images."],
    ["Печатайте в масштабе 100%. Стороны с продолжением идут последовательно, как в новом примере. Длинные правила автоматически переходят на следующую сторону.", "Print at 100% scale. Continuation sides follow in order. Long rules automatically continue on the next side."],
    ["PNG, JPG или WebP · до 10 МБ. Логотип целиком вписывается в квадрат, как в Stats. Прозрачность PNG сохраняется. Появится на карточках и в библиотеке, войдёт в PDF и TTS.", "PNG, JPG or WebP · up to 10 MB. The logo fits inside a square, as in Stats. PNG transparency is preserved. It appears on cards and in the library, PDF and TTS."],
    ["Выберите область картинки для заголовка профиля. Исходник остаётся доступен для повторной обрезки. Сохраняется в проекте, PDF и TTS.", "Choose the image area for the profile header. The original remains available for recropping. Saved in the project, PDF and TTS."],
    ["Картинка появится после текста правила. Если места не хватит, она перейдёт на следующую сторону. Сохраняется в проекте, PDF и TTS.", "The image appears after the rule text and continues on the next side if needed. Saved in the project, PDF and TTS."],
    ["Выделите текст и нажмите Ж, К, «Оранжевый» или выберите кегль. Повторное нажатие «Оранжевый» снимает цвет. Кнопки 💀, ▶ и ◆ вставляют черепок, зелёный треугольник и красный ромб в позицию курсора. Для пунктов действия ставьте ▶ или ◆ в начале новой строки — продолжение выровняется по тексту. Без выделения кегль применяется ко всему полю.", "Select text and choose B, I, Orange or a font size. Click Orange again to remove the color. The 💀, ▶ and ◆ buttons insert a skull, green triangle or red diamond at the cursor. Start an action paragraph with ▶ or ◆ to align wrapped lines with its text. Without a selection, font size applies to the whole field."],
    ["**жирный**", "**bold**"], ["*курсив*", "*italic*"], ["***оба***", "***both***"],
    ["[color=orange]оранжевый 💀[/color]", "[color=orange]orange 💀[/color]"], ["[size=12]текст[/size]", "[size=12]text[/size]"],
    [". Размер — от 6 до 24 пт. Для обычной звёздочки используйте", ". Size: 6 to 24 pt. For a literal asterisk, use"],
    ["Аккаунт KT Companion", "KT Companion account"], ["Никнейм", "Nickname"],
    ["Никнейм или почта", "Nickname or email"],
    ["Игровой ник (необязательно)", "Player nickname (optional)"], ["Единый аккаунт для Студии и турнирной системы.", "One account for Studio and the tournament system."],
    ["Начните с пустой команды или создайте свою копию готового шаблона.", "Start with an empty team or make your own copy of a template."],
    ["Состав и правила команды", "Team selection and rules"], ["Переименовать киллтим", "Rename kill team"],
    ["Сохранить название", "Save name"], ["Обновить список", "Refresh list"], ["Удалить команду?", "Delete team?"], ["Удалить команду", "Delete team"],
    ["Название команды изменено.", "Team renamed."], ["Команда удалена.", "Team deleted."],
    ["Введите название команды.", "Enter the team name."], ["Сначала сохраните команду в аккаунте.", "Save the team to your account first."],
    ["Правки только в этом браузере · войдите для сохранения", "Edits are only in this browser · sign in to save"],
    ["Сохраняю изменения…", "Saving changes…"], ["Копия шаблона создана.", "Template copy created."],
    ["Пустой проект создан. Укажите название команды и добавьте карточки.", "Empty project created. Name your team and add cards."],
    ["Собираю PDF…", "Building PDF…"], ["Файл опубликованной команды готов.", "Published team export is ready."],
    ["Выберите два разных архетипа", "Choose two different archetypes"], ["Заголовок", "Heading"], ["Тема", "Category"],
    ["Лор или описание", "Lore or description"], ["Расположение изображений", "Image layout"],
    ["Крупные изображения на всю ширину", "Large full-width images"], ["Галерея в две колонки", "Two-column gallery"],
    ["Изображения", "Images"], ["+ Добавить картинки", "+ Add images"], ["Эта страница войдёт в PDF после карточек.", "This page appears after the cards in the PDF."],
    ["Пароли не совпадают.", "Passwords do not match."], ["Неверный никнейм, адрес почты или пароль.", "Invalid nickname, email, or password."],
    ["Это имя пользователя уже занято.", "This username is already taken."], ["Слишком много попыток. Попробуйте позже.", "Too many attempts. Try again later."],
    ["Не удалось войти. Попробуйте ещё раз.", "Could not sign in. Try again."],
    ["Не удалось связаться с сервером. Проверьте соединение и повторите попытку.", "Could not reach the server. Check your connection and try again."],
    ["Войти / проверить вход", "Sign in / check session"], ["Не удалось выйти. Повторите попытку.", "Could not sign out. Try again."],
    ["Предыдущая сторона", "Previous side"], ["Следующая сторона", "Next side"], ["Закрыть", "Close"],
    ["Закрыть окно входа", "Close sign-in dialog"], ["Закрыть экспорт", "Close export"], ["Закрыть просмотр команды", "Close team viewer"],
    ["Разделы студии", "Studio sections"], ["Вход или регистрация", "Sign in or register"],
    ["Карты игрока 1", "Player 1 cards"], ["Карты игрока 2", "Player 2 cards"], ["Порядок активаций", "Activation order"],
    ["Добавить оружие", "Add weapon"], ["+ Добавить оружие", "+ Add weapon"], ["Сохранить профиль", "Save profile"],
    ["Новый профиль с нуля", "New blank profile"],
    ["«Сохранить профиль» добавляет оружие в список этого проекта. Повторное сохранение с тем же названием, типом и режимом обновляет профиль. Уже добавленное на карточки оружие редактируется отдельно.", "“Save profile” adds the weapon to this project's list. Saving the same name, type and mode updates that profile. Weapons already placed on cards are edited separately."]
  ];
  const ru = new Map(), en = new Map(), ruUpper = new Map(), enUpper = new Map();
  for (const [a, b] of pairs) {
    ru.set(a, a); ru.set(b, a); en.set(a, b); en.set(b, b);
    for (const source of [a, b]) { ruUpper.set(source.toUpperCase(), a.toUpperCase()); enUpper.set(source.toUpperCase(), b.toUpperCase()); }
  }
  const patterns = [
    [/^Собираю карты и жетоны: (\d+) \/ (\d+)$/, "Building cards and tokens: $1 / $2"],
    [/^ГРУППА ВЫБОРА (\d+)$/, "SELECTION GROUP $1"], [/^Всего в группах: (\d+) оперативников$/, "Total in groups: $1 operatives"],
    [/^Шаблон состава · (\d+ × \d+) мм$/, "Selection template · $1 mm"], [/^Страница (.+)$/, "Page $1"], [/^Сторона (.+)$/, "Side $1"],
    [/^Команд: (\d+)$/, "Teams: $1"], [/^Оперативников: (\d+)$/, "Operatives: $1"], [/^(\d+) на этой карте$/, "$1 on this card"],
    [/^Сохранено в аккаунте · (.+)$/, "Saved to account · $1"], [/^Автор:$/, "Author:"], [/^Есть публикация · (.+)$/, "Published · $1"],
    [/^(.+) \/ КАРТОЧКИ$/, "$1 / CARDS"], [/^(.+) \/ АЛЬБОМ$/, "$1 / ALBUM"],
    [/^(.+) · стр\. (\d+)$/, "$1 · p. $2"], [/^(\d+ × \d+) мм$/, "$1 mm"],
    [/^Создать копию шаблона · (.+)$/, "Copy template · $1"], [/^Equipment (.+)$/, "$1 equipment"],
    [/^(.+) · (\d+) карт · (\d+) двусторонних$/, "$1 · $2 cards · $3 double-sided"],
    [/^(.+) · (\d+) карт · (\d+) двусторонних · Есть незаполненные места$/, "$1 · $2 cards · $3 double-sided · Some slots are incomplete"],
    [/^Готово: (\d+) карт · (.+)$/, "Ready: $1 cards · $2"],
    [/^Собираю листы карт: (\d+) \/ (\d+)$/, "Building card sheets: $1 / $2"],
    [/^↓ Скачать (.+) · ([\d.]+) МБ$/, "↓ Download $1 · $2 MB"],
    [/^(\d+) профилей оперативников с вариантами оружия\. Характеристики, способности и правила берутся из текущих карточек команды\.$/, "$1 operative profiles with weapon options. Stats, abilities and rules come from the current team cards."],
    [/^Версия (.+) · опубликовано (.+)$/, "Version $1 · published $2"], [/^Подпись (\d+)$/, "Caption $1"],
    [/^Материал занимает (\d+) стр\. A4\. Все страницы войдут в PDF\.$/, "Content spans $1 A4 pages. All pages are included in the PDF."],
    [/^Команда «(.+)» опубликована в библиотеке\.$/, "Team “$1” published in the library."]
  ];
  const locale = () => window.KTAppearance?.locale || document.documentElement.lang || "ru";
  const sections = new Map();
  function register(section, { pairs = [], patterns = [] } = {}) {
    const dictionaries = { ru: new Map(), en: new Map(), ruUpper: new Map(), enUpper: new Map(), patterns };
    for (const [a, b] of pairs) {
      for (const source of [a, b]) {
        dictionaries.ru.set(source, a); dictionaries.en.set(source, b);
        dictionaries.ruUpper.set(source.toUpperCase(), a.toUpperCase());
        dictionaries.enUpper.set(source.toUpperCase(), b.toUpperCase());
      }
    }
    sections.set(section, dictionaries);
    schedule();
  }
  function text(value) {
    const key = value.trim().replace(/\s+/g, " ");
    const english = locale() === "en";
    const section = sections.get(document.body.dataset.companionSection);
    const translation = section?.[english ? "en" : "ru"].get(key)
      ?? section?.[english ? "enUpper" : "ruUpper"].get(key)
      ?? (english ? en : ru).get(key) ?? (english ? enUpper : ruUpper).get(key);
    if (translation !== undefined) return value.replace(value.trim(), translation);
    if (english) for (const [pattern, replacement] of section ? (section.all ||= [...section.patterns, ...patterns]) : patterns) if (pattern.test(key)) return key.replace(pattern, replacement);
    return value;
  }
  const skip = 'script,style,svg,textarea,input,[contenteditable],[data-ui-skip],.physical-card,#record-list,.project-name,.team-tile h2,.team-tile>p:not(.draft-note),.team-author a,.nested>summary:not([data-ui-label]),.project-templates [data-create-project]:not([data-create-project="empty"]) strong,#publication-title,.published-card h3,#logPreview,select[data-field$="operativeId"] option:not([value=""]),#source-equipment option:not([value=""]),#weapon-profile-select option:not([value=""])';
  const originals = new WeakMap(), attributes = new WeakMap();
  const labelled = "[placeholder],[title],[aria-label]", labels = ["placeholder", "title", "aria-label"];
  function translateText(node) {
    if (!node.parentElement || node.parentElement.closest(skip)) return;
    const previous = originals.get(node);
    const source = previous && node.data === previous.output ? previous.source : node.data;
    const output = text(source);
    originals.set(node, { source, output });
    if (output !== node.data) node.data = output;
  }
  function translateLabels(element) {
    if (element.closest("svg,.physical-card,[data-ui-skip]")) return;
    let saved = attributes.get(element); if (!saved) { saved = {}; attributes.set(element, saved); }
    for (const attr of labels) {
      const current = element.getAttribute(attr); if (current === null) continue;
      const previous = saved[attr]; const source = previous && current === previous.output ? previous.source : current;
      const output = text(source); saved[attr] = { source, output };
      if (output !== current) element.setAttribute(attr, output);
    }
  }
  function translate(root = document.body) {
    const tournament = document.body.dataset.companionSection === "tournament";
    if (tournament && root === document.body) root = document.querySelector(".companion-utility");
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) translateText(node);
    for (const element of root.querySelectorAll(labelled)) translateLabels(element);
  }
  // One look for every date of the site: "24 дек. 2026" and, with the time,
  // "24 дек., 19:30". The year is left out only next to a time of this year.
  function date(value, { time = false } = {}) {
    const at = new Date(value ?? NaN);
    if (!Number.isFinite(at.getTime())) return "";
    const year = !time || at.getFullYear() !== new Date().getFullYear();
    return new Intl.DateTimeFormat(locale() === "en" ? "en-GB" : "ru-RU", {
      day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}),
      ...(time ? { hour: "2-digit", minute: "2-digit" } : {})
    }).format(at).replace(/\s*г\.(?=,|$)/, "");
  }
  function tournamentDate(event, { poster = false, time = true } = {}) {
    const at = new Date(event.startsAt ?? NaN);
    if (!Number.isFinite(at.getTime())) return "";
    const ru = locale() === "ru", language = ru ? "ru-RU" : "en-GB";
    const online = event.venueMode === "tts";
    const timeZone = online ? undefined : event.calendarTimeZone || "UTC";
    const day = at.toLocaleDateString(language, {
      timeZone, day: "numeric", month: poster ? "long" : "short", ...(!poster && { year: "numeric" })
    }).replace(/\s*г\.$/, "");
    if (!time) return day;
    let clock = at.toLocaleTimeString(language, {
      timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset"
    });
    if (timeZone === "Europe/Moscow") clock = clock.replace("GMT+3", ru ? "МСК" : "MSK");
    return day + " · " + clock + (online ? (ru ? " (ваше время)" : " (your time)") : "");
  }
  function entryFee(value) {
    if (value === 0) return locale() === "ru" ? "Бесплатно" : "Free";
    return new Intl.NumberFormat(locale(), { style: "currency", currency: "RUB", minimumFractionDigits: 0 }).format(value);
  }
  // The page switch under a long list. Threads of comments use "Показать ещё"
  // instead: there people read on, here they look something up.
  function pager(pagination, { attribute = "data-page", button = "small-button", extra = "" } = {}) {
    const total = pagination?.totalPages || 0, page = pagination?.currentPage ?? pagination?.page ?? 1;
    if (total <= 1) return "";
    const english = locale() === "en";
    const control = (target, label) => `<button type="button" class="${button}" ${extra} ${attribute}="${target}"${target < 1 || target > total ? " disabled" : ""}>${label}</button>`;
    return `<nav class="kt-pager" data-ui-skip aria-label="${english ? "Pages" : "Страницы"}">${control(page - 1, english ? "Previous" : "Назад")}<span>${english
      ? `Page ${page} of ${total}` : `Страница ${page} из ${total}`}</span>${control(page + 1, english ? "Next" : "Далее")}</nav>`;
  }
  window.KTUI = { text, translate, locale, register, date, tournamentDate, entryFee, pager };
  // A full pass visits every text node of the page, so a DOM change is answered by
  // translating only the nodes it touched. Whatever changes how every node should
  // read (the language, the section, a new dictionary) still runs the full pass.
  const added = new Set(), changed = new Set();
  let queued = false, full = true, applied = "";
  function flush() {
    queued = false;
    const roots = [...added], targets = [...changed];
    added.clear(); changed.clear();
    const section = document.body.dataset.companionSection || "", state = locale() + "|" + section;
    if (full || state !== applied || section === "tournament" || roots.length > 200) {
      if (full || state !== applied) {
        const title = text(document.title || "");
        if (title && title !== document.title) document.title = title;
      }
      full = false; applied = state; translate();
      return;
    }
    for (const node of roots) {
      if (!node.isConnected) continue;
      if (node.nodeType === 3) translateText(node);
      else if (node.nodeType === 1) { if (node.matches(labelled)) translateLabels(node); translate(node); }
    }
    for (const node of targets) {
      if (!node.isConnected) continue;
      if (node.nodeType === 3) translateText(node); else translateLabels(node);
    }
  }
  function schedule(records) {
    if (!Array.isArray(records)) full = true;
    else for (const record of records) {
      if (record.type === "childList") for (const node of record.addedNodes) added.add(node);
      else changed.add(record.target);
    }
    if (queued) return;
    queued = true; queueMicrotask(flush);
  }
  new MutationObserver(schedule).observe(document.body,
    { childList:true, characterData:true, subtree:true, attributes:true, attributeFilter:labels });
  window.addEventListener("kt:locale", schedule);
  flush();
})();
