# Рабочие правила KT Companion

Применяй эти договорённости в каждом чате этого репозитория. Выбирай проверки по затронутому сценарию.

- Перед фиксом или релизом проверь текущую ветку, рабочие изменения и целевую версию. Последние выпуски сверяй по тегам и [публичному журналу в целевой ветке](docs/documentation/ru/changelog.md). Переноси в релиз только согласованные изменения.
- Доводи задачу до результата, который пользователь может открыть, запустить или проверить. Обратимые решения в пределах задачи принимай самостоятельно. Если неоднозначность влияет на результат, изучи код и доступные материалы. Если выбора всё ещё нет, задай один конкретный вопрос.
- Применяй `anti-defensive-writing` к ответам в чате, текстам интерфейса, документации и заметкам о релизе. Начинай итог с результата, указывай, чем он проверен, и прямо называй существенную непроверенную часть. Убирай оправдания и повторные оговорки.

## Проверка исправления

- Для изменений прав проследи действие от кнопки до серверного обработчика. Выбери разрешение для конкретной операции в [модели доступа](src/domain/access.js) и проверь его применение в [API](src/api/authorization.js). Например, управление турниром, назначение судей и завершение турнира имеют отдельные проверки. Проверь доступ администратора и затронутой роли, а также отказ для пользователя без этого права.
- При изменении турнирных списков проверяй порядок до пагинации, в том числе на границе страниц. Учитывай отдельные правила публичного списка, управления и раздела «Мои турниры».
- При изменении наборов карт, террейна или колод проверь создание новой записи и открытие старой. Сохраняй ранее назначенное значение при редактировании других полей и при поддерживаемом импорте. Для случайной карты проверь, что в матче видны фактически выпавшие выпуск и номер.
- При изменении общих ресурсов турнирной страницы открой её через сайт и по прямой ссылке. Сверь версии ресурсов в [HTML приложения](public/index.html) и [странице, которую формирует сервер](src/http/seo.js). Для общего компонента проверь затронутые клиенты, включая узкий экран.

## Local previews for user testing

Whenever deploying or starting this project locally for the user to test, complete
administrator autologin before handing over the preview. This is the user's standing
instruction; do not ask again whether to create a local test administrator or sign in.

- Verify that the app and database are local. Use a dedicated, reusable local test
  administrator, such as `LocalPreviewAdmin`, and a normal application session.
- Open the preview already authenticated, or configure the local preview launcher so
  opening or refreshing the supplied local URL automatically signs the user in.
  Signing in only inside the agent's separate browser does not satisfy this rule.
- Keep any autologin helper and session material in ignored local runtime files under
  `work/`. Keep production authentication unchanged and never enable autologin for a
  remotely hosted app or a remote/production database.
- Verify the static page and `/api/me`, including `user.isAdmin === true`, and check
  that administrator controls are available. Give the user the ready-to-use local URL
  instead of a list of accounts with unknown passwords or a manual login requirement.
- If the user explicitly requests anonymous access or testing another role, follow
  that request for the relevant preview.

## Automated tests

GitHub Actions CI (`.github/workflows/ci.yml`) selects affected service tests on
pushes to `main` and `release/**`, and on pull requests to `main`. Shared guards always accompany selected root
tests; shared backend changes select all root tests. Combat Lab runs separately
when its sources, build tooling, CI workflow or Node.js runtime requirements change.
The manual workflow dispatch runs the full suite. Integration checks use a dedicated
PostgreSQL test database, including real isolated service roles and processes.

Run relevant automated tests locally as needed. Use a dedicated local test
database for integration checks. See [local development](docs/local-development.md).

Check the CI result for the relevant commit and diagnose failures from the
failed job's logs. Do not treat an older successful run as validation of newer changes.

Visual inspection and local page/API availability checks remain part of the
preview workflow.

## Выпуск в production

- Сохраняй все проверки. Перед выпуском сверь по короткой сводке ветку, рабочее дерево, `origin/main`, версию, тег, последнюю запись журнала и состав коммитов. Выпускай из чистой ветки. При параллельных правках используй отдельную чистую копию согласованного коммита.
- Для патча один раз запусти `npm run release -- --notes`, передав в stdin JSON с массивами строк `ru` и `en`. Для локальной подготовки есть `--prepare`. После остановки устрани причину и продолжай из подготовленной ветки через `npm run release` без `--notes`.
- Скрипт сам следит за GitHub Actions. Жди завершения того же процесса длинными интервалами без параллельного опроса и сообщений при неизменном статусе. В контекст выводи только SHA, ссылки, строки `OK` или `STOP` и код выхода. При сбое читай сначала фрагмент лога упавшего шага.
- Код 0 и строки `OK` для итогового SHA подтверждают выполненные проверки. Не дублируй их вручную. Отдельно выполни всё, что скрипт не покрыл, включая проверки изменённых сценариев UI и API. При смене SHA проверь новый коммит. В итоге кратко укажи версию, результат, ссылки на CI и деплой и непроверенные пункты.

### Обязательные проверки

- До тега сверь `package.json`, `package-lock.json`, ресурсы, миграцию, `CHANGELOG.md` и `docs/documentation/{ru,en}/changelog.md`. В обеих локалях укажи версию, дату и одинаковые по смыслу изменения для пользователей.
- Для одного SHA требуются успешные CI релизной ветки и `main`, [деплой](.github/workflows/deploy.yml) тега `vMAJOR.MINOR.PATCH`, проверки приложений и серверной копии БД. Сверь `X-KT-Release` и обе записи из БД через `/api/documentation/ru/changelog` и `/api/documentation/en/changelog`. Недостающие записи опубликуй через редактор или точечную миграцию, сохранив ручные правки и историю. Повтори проверку.
- После серверной копии штатная команда сама запускает `Y:\Backups\KTCompanion\Sync-Backups.ps1 -BackupRoot Y:\Backups\KTCompanion` на рабочем Windows-ПК. Синхронизация однократная. Проверь код 0, полный SHA в `last-sync.json`, целостность и наличие не более двух полных снимков. Копии и временные загрузки храни только в `Y:\Backups\KTCompanion`. При ошибке сохраняй имеющиеся копии. Если ПК или диск недоступен, отметь локальную копию как ожидающую и продолжи после восстановления доступа. Расписание, опрос и запуск при входе для копирования отключены.

## Shared services and clients

- For mobile work, identify the affected client. This repository owns the mobile
  website, Telegram Mini App (`/miniapp`), bot and shared backend API. Native
  Android/iOS screens live in the `kt-companion-mobile` repository linked in
  [README.md](README.md). For a shared API change, check the contract used by
  the affected clients.
- For changes to match results or permissions, follow the affected player's or
  organizer's action through the client to the tournament backend. Reuse the
  existing scoring and authorization logic. For a preview, check the affected
  role and entry point; an admin session alone cannot verify a player's access.
  See [Telegram Mini App](docs/telegram-miniapp.md).
- For changes that cross service boundaries, consult the ownership table and
  database contracts in [service separation](docs/service-separation.md).
  Check that each affected service can perform the operation with its own
  database role in the split deployment.
- When changing shared UI assets or generated sign-in fields, edit their source
  and run `npm run assets:sync` to refresh the generated files and cache keys.
  [The sync script](scripts/sync-shared-assets.js) lists its inputs.

## Kill Team rules in training content

- For a Know Thy Kill Team question or answer correction, check the course
  scope and source records in the [question bank guide](src/training-data/README.md).
  Record the rules publication and section supporting the answer. Follow the
  guide's versioning process so past answers retain the wording the player saw.
