# Коннектор Vane для Claude (OAuth) и публикация в каталоге

## Как это работает
Удалённый MCP-сервер `https://vaneapp.dev/api/v1/mcp` теперь с OAuth 2.1:

1. Claude вызывает MCP без токена → 401 с `WWW-Authenticate: Bearer resource_metadata=…`.
2. Читает `/.well-known/oauth-protected-resource` и `/.well-known/oauth-authorization-server`, сам регистрируется (`POST /api/oauth/register`, без секрета, PKCE S256).
3. Открывает `/connect` — страница Vane: вход → кнопка **Allow** (или список «Use one of my own API keys»: свои ключи выбираются кликом, ключи Claude сверху, можно и вставить).
4. `POST /api/oauth/authorize` создаёт ключ «Claude connector» (live, если в плане есть API, иначе test) либо принимает выбранный кликом (`keyId`) или вставленный (`apiKey`) ключ пользователя, и возвращает код. Grant хранит только `key_id`, секрет ключа не хранится.
5. `POST /api/oauth/token` обменивает код на access-токен (1 час) и refresh-токен (90 дней, одноразовый, ротация). Повторное использование кода или refresh-токена отзывает весь grant.
6. На каждый вызов MCP запрос внутри обрабатывается как запрос с ключом grant'а (по его id, в памяти процесса), поэтому квоты, тест-режим и лимиты те же, что у API.

Отключение: удалить ключ «Claude connector» в дашборде (API keys) — токены сразу перестают работать.
Старый способ (ключ в заголовке/конфиге Claude Desktop) работает как раньше.

## Команды и вкладка в дашборде

MCP prompts (слэш-команды): post, draft, channels, upcoming, recent, drafts, reschedule (платные: analyze, series). Инструмент vane_list_posts читает очередь и историю (в очереди у каждого поста показан `group=<id>`).

### Отмена поста в выбранных сетях (`vane_cancel_post`)

Посты одной группы (ушли «вместе») в базе отдельные строки, по одной на канал. Инструмент принимает `group_id` из `vane_list_posts`, необязательный список `channels` (id, имя или платформа: например `devto`) и `confirm`. Без `confirm: true` ничего не меняется: ответ говорит, где пост был бы отменён и где останется («в Telegram остаётся, на Dev.to отменяется»). С `confirm: true` для каждой выбранной строки выполняется тот же `DELETE /api/v1/posts/:id`, что и в публичном API, остальные каналы группы не затрагиваются. Если `channels` не указан, отменяется пост во всех каналах, где он ещё запланирован. Тестовый ключ только проверяет и ничего не меняет. Подтверждение двойное: клиент Claude спрашивает перед вызовом (`destructiveHint: true`), а сервер сам не отменяет без `confirm: true`.

Граница: отменить можно только пост со статусом `scheduled`. Уже отправленный пост из сети не удаляется (для этого нужны удаление и снятие с публикации отдельно в каждой сети: Telegram, Dev.to, Bluesky и т. д.). Единица квоты при отмене не возвращается (как у API). Команды кредиты Vane AI не тратят: draft пишет сам Claude и ставит пост только после одобрения.

Инструкция по ручному подключению лежит во вкладке Claude в дашборде постинга (/app#claude).

## Что сделать владельцу
1. Смержить PR и **запустить весь `schema.sql` в D1 Console** (новые таблицы `oauth_*`).
2. На Pages должна быть задана `ENCRYPTION_KEY` (уже есть) — ключ grant'а хранится зашифрованным.
3. Проверить: Claude → Settings → Connectors → Add custom connector → URL выше → Connect.

## Публикация в каталоге Claude (Connectors Directory)

Сверено с официальным чек-листом Anthropic (Connector pre-submission checklist и Submit a connector, декабрь 2026). Тест `scripts/connector-review-unit.mjs` проверяет в коде всё, что можно проверить автоматически.

### Черновики, правка поста, детали, сниппеты, медиа (версия 1.1.0)

Эти инструменты работают напрямую с библиотеками дашборда (`lib/postdrafts.ts`, `lib/postedit.ts`, `lib/snippets.ts`, `lib/library.ts`): публичного REST для них нет (чтобы не расширять публичный API и его спецификацию).
- `vane_list_drafts`, `vane_save_draft` (создать или изменить по `id`; лишь то, что передано, остальное остаётся), `vane_delete_draft`, `vane_schedule_draft`. В Vane **у черновика нет времени**: только текст, каналы и картинка; время задаётся при `vane_schedule_draft`. Лимит `DRAFTS_MAX = 5`: шестой черновик отклоняется с понятным текстом (в дашборде самый старый молча вытесняется, коннектор так не делает). Черновики приватные и ничего не публикуют, поэтому работают и с test-ключом. `vane_schedule_draft` идёт через `vane_create_post` (те же проверки, квота, идемпотентность); черновик удаляется только если пост реально создан (live-ключ), при test-ключе остаётся.
- `vane_update_post` (`group_id` + `text` / `scheduled_at` / `media_url`): меняет все строки группы со статусом `scheduled` одним батчем, через те же проверки, что у нового поста (`validateCreatePost`: лимиты сетей, модерация, картинки, время в будущем, активные каналы). Квоту не расходует. Строки в `processing`/`sent` не трогает и говорит об этом; если менять уже нечего, ответ «can no longer be edited». Пост «на пороге» (время уже прошло, отправитель ещё не взял) можно только перенести. Test-ключ только проверяет. Теги постов на странице Vane переиндексируются.
- `vane_get_post`: одна группа: полный текст, время, картинка, статус и ошибка по каждому каналу, ссылка.
- `vane_upload_media`: загрузка картинки или видео для поста. Без аргументов даёт одноразовую ссылку на 30 минут (`upload_url` для кода, `page_url` для человека), с `ticket` отвечает, пришёл ли файл, и отдаёт `media_url`. Видео удаляется из Vane после отправки поста. Описание (alt) задаёт `media_alt` в `vane_create_post`, `vane_update_post` и `vane_save_draft`.
- `vane_list_snippets` (`q` по названию и тексту) и `vane_list_media` (`kind`, `q`; url можно подставлять в `media_url`): только чтение.
- Тесты: `scripts/mcp-drafts-unit.mjs`.

### Где подавать и кто может
**claude.ai/directory/manage** → «Submit new» → «MCP connector» (то же через Admin settings → Directory → Submissions). Любой платный план Claude (Pro, Max, Team, Enterprise; на Team/Enterprise подаёт Owner). С бесплатного аккаунта подать нельзя. Старая форма через support.claude.com и Console не работает. Актуальные правила Anthropic: `https://claude.com/docs/connectors/building/submission`, критерии ревью: `.../building/review-criteria`, требования к авторизации: `.../building/authentication`.

### Что проверяет ревью (и что у нас)
| Требование каталога | У Vane |
|---|---|
| Чтение и запись в разных инструментах, нет «api_request» | Да: читают `vane_list_*`, `vane_get_post`, `vane_get_voice`, `vane_best_times`, `vane_analyze_performance`; пишут `vane_upload_media`, `vane_create_post`, `vane_update_post`, `vane_cancel_post`, `vane_save_draft`, `vane_delete_draft`, `vane_schedule_draft`, `vane_create_series`. Ни у кого нет параметров method/path |
| У каждого инструмента `title` и `readOnlyHint` / `destructiveHint` | Да, у всех семнадцати (у платных `title` теперь и на верхнем уровне). Инструменты записи помечены `destructiveHint: true`: они публикуют на публичные страницы или отменяют посты, поэтому Claude всегда спрашивает перед вызовом |
| Имена до 64 символов | Да (самое длинное `vane_analyze_performance`) |
| Описания только говорят, что делает инструмент; без «always / never / call this first / tell the user» | Переписаны. Тест ищет такие обороты |
| Нет вызова внешнего ПО, нет скрытых и закодированных инструкций, нет рекламы | Да |
| Не «Internal Server Error» без деталей; ошибки подсказывают, что делать | Да: «No such channel: … Connected: …», «text is required.», «channels is required: …», сообщения о квоте и плане |
| Разумный размер ответов | Списки обрезаются (до 20 групп постов, 20 сниппетов, 20 файлов; черновиков не больше 5), серия до 14 постов |
| Не собирать данные переписки, не читать память и файлы Claude | Да: получаем только аргументы вызова |
| Свой API, домен сервера совпадает с сервисом | `vaneapp.dev/api/v1/mcp` |
| Не переводит деньги, не генерирует изображения, видео, аудио ИИ | Да (картинка только по ссылке `media_url`) |
| OAuth 2.0, DCR, PKCE S256, 401 с `WWW-Authenticate: resource_metadata` | Да (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `/api/oauth/register`, `/api/oauth/token`) |
| Публичная документация | `https://vaneapp.dev/claude` (подключение, инструменты, данные, отключение, проблемы) |
| Политика конфиденциальности с данными, хранением, третьими сторонами, контактом | `https://vaneapp.dev/privacy`, раздел 7 «Claude connector (MCP)» |
| Тестовый аккаунт «со всеми данными» | Создать вручную (см. ниже) |

### Тестовый аккаунт для ревьюера (создать до подачи)
Ревьюеру нужны все семнадцать инструментов, а платные видны только на платном плане, поэтому аккаунт должен быть платным. Для проверки на Verified ревьюер вручную вызывает **каждый** инструмент, поэтому лучше, чтобы всё работало по-настоящему, а не в режиме симуляции.
1. Зарегистрировать `reviewer@…` (любая почта, к которой есть доступ), подтвердить почту.
2. В `/admin → Users` выдать аккаунту план **Pro** и **API add-on** (без оплаты): тогда коннектор получит live-ключ, и цепочки «создать → изменить → отменить» и «черновик → запланировать» работают целиком. (Вариант попроще, но слабее: Pro без API add-on даёт test-ключ: создание, правка и отмена только имитируются, а у имитированного поста нечего править; ревьюер может счесть это неработающим инструментом.)
3. Подключить 2 **тестовых** канала, созданные специально для ревью и не читаемые чужой аудиторией (закрытый Telegram-канал и пустой Bluesky-аккаунт): ревьюер публикует по-настоящему, но никто посторонний этого не увидит.
4. Заполнить аккаунт: 2–3 запланированных поста на ближайшие дни (чтобы было что править и отменять), хотя бы 5 отправленных постов за последние недели и один неудачный с текстом ошибки (для `vane_analyze_performance`, `vane_best_times`, `vane_get_post`), 2 черновика, 2 сниппета, 2 файла в медиабиблиотеке (картинка и видео), сохранённый tone of voice (AI-вкладка).
5. Логин и пароль вводятся только в шаге «Test & launch» портала.
6. Не менять пароль и план, пока идёт ревью. После ревью почистить тестовые данные только если Anthropic не просит иного.
### Тексты для портала (копировать как есть)
Поиск в каталоге и подсказки Claude в чате (Suggested Connectors) опираются на название, короткое и полное описание и категории; ранжирование идёт по использованию. Поэтому в текстах стоят слова, которыми люди ищут такое: auto-posting, scheduler, social media, cross-posting, drafts, content calendar. Не писать то, чего Vane не умеет (сети только из списка ниже).

**Name (до 100):** Vane: Social Media Scheduler & Auto-Posting

**Short description (до 200):** Auto-post and schedule to Telegram, Bluesky, Mastodon, Threads, X, LinkedIn and more from Claude: write drafts, reschedule, see results. Uses your own Vane account.

**Description (до 2000):**
Vane is a social media scheduler and auto-posting service for many channels at once. This connector lets you run it from a Claude conversation: write a post with Claude, keep it as a draft, edit it, and schedule it to Telegram, Bluesky, Mastodon, Threads, X, LinkedIn, Discord, Slack, Facebook, Instagram, Pinterest, Reddit, Dev.to, Hashnode or your Vane page.

What you can ask Claude to do:
- Show the channels you have connected, and schedule a post (with an optional image) to one or several of them at a time you give, or right away.
- Save drafts, change them with Claude, and schedule a draft when it is ready.
- Change the text, time or picture of a post that is already scheduled, or cancel it on some channels only.
- See what is scheduled, what went out, and why a post failed on a channel.
- Reuse your saved text snippets and the pictures in your media library.
- On a paid Vane plan: read which of your own posts did best (by network, day, time, length, media), find the best free time slots, read your saved tone of voice, and schedule a series of up to 14 posts in one call, with a preview first.

You sign in with your own Vane account (OAuth 2.0 with PKCE) and press Allow. Vane creates one key called "Claude connector" that you can delete at any time in the dashboard, which ends the connection at once. The connector only posts to channels you have already connected in Vane, and the tools that publish or change a public post ask for your confirmation. It cannot read your passwords, billing details or channel credentials, change your plan or move money, and it does not generate images, video or audio. Vane receives only the arguments of the tool calls; it does not read your Claude conversations, memory or files.

The same plan quota, rate limit and test mode as the Vane API apply. A free Vane account (30 posts) is enough to try it.

**Categories:** Marketing, Social media, Productivity (выбрать 1–5 ближайших из имеющихся в портале; если есть «Content» или «Communication», добавить)

**Documentation URL:** https://vaneapp.dev/claude

**Privacy policy URL:** https://vaneapp.dev/privacy

**Support:** форма на https://vaneapp.dev/about#contact

**Server URL:** https://vaneapp.dev/api/v1/mcp

### Use cases (шаг 4)
- Auto-post and schedule a post to several social networks from a conversation, at a time you choose or right away.
- Write a post with Claude, keep it as a draft, edit it, then schedule it.
- Move a scheduled post to another time, fix its text or picture, or cancel it on some channels only.
- Check what is scheduled and what already went out, and see why a post failed.
- (Paid) Learn what works from your own results and plan a week of posts in your voice.
Нужно: аккаунт Vane (бесплатного хватает) и хотя бы один подключённый канал. Читает и пишет.
Примеры запросов для описания: «Schedule this to Telegram and Bluesky tomorrow at 9:00», «Save this as a draft and shorten it», «Move my 9:00 post to 11:00», «Why did my last post fail?», «Plan five posts for next week in my voice».

### Company (шаг 5)
AKERR-SHY s.r.o., Solec 10, 294 02 Kněžmost, Czech Republic, https://vaneapp.dev. Контакт для ревью: почта из `/about#contact`.

### Authentication (шаг 6)
Required. OAuth 2.0, динамическая регистрация клиента (DCR), PKCE S256. Anthropic-held credentials не нужны.

### Data handling (шаг 7)
Own first-party API. Не обрабатываются медицинские данные. Нет спонсируемого контента.

### Test & launch (шаг 8): готовый текст
1. Open Claude → Settings → Connectors → Add custom connector, paste `https://vaneapp.dev/api/v1/mcp`, choose Connect.
2. On the Vane page sign in with the reviewer account (login and password are in the fields above) and press Allow. The account is on a plan with API access, so the connection is live; the two channels are private test channels, so nothing reaches a real audience.
3. Ask: "Show my Vane channels." (vane_list_channels)
4. Ask: "What do I have scheduled?" and "What went out lately?" (vane_list_posts, upcoming and history). Then: "Show me the post that failed." (vane_get_post)
5. Ask: "Schedule 'Review test' to Telegram tomorrow at 9:00 UTC." (vane_create_post). Claude asks for confirmation first.
6. Ask: "Move that post to 11:00 UTC and change the text to 'Review test, edited'." (vane_update_post).
7. Ask: "Cancel the post 'Review test'." (vane_cancel_post). Claude first shows a preview, then repeats the call with confirm: true after you agree.
8. Ask: "Show my drafts." (vane_list_drafts). "Make the first one shorter and save it." (vane_save_draft). "Schedule it for tomorrow at 10:00 UTC on Telegram." (vane_schedule_draft). "Save a new draft: 'Delete me'", then "Delete that draft." (vane_save_draft, vane_delete_draft)
9. Ask: "Show my saved snippets." (vane_list_snippets) and "What is in my media library?" (vane_list_media)
10. Ask: "How are my posts doing?" (vane_analyze_performance), "When should I post next?" (vane_best_times), "Show my tone of voice" (vane_get_voice).
11. Ask: "Plan three posts about our launch, preview first." then confirm (vane_create_series, dry_run then real).
12. Disconnect: Claude → Settings → Connectors → Vane → Disconnect; or delete the key "Claude connector" in the Vane dashboard → API keys. Reconnecting reuses the same key (no new key per attempt).
Все семнадцать инструментов вызваны вручную через MCP Inspector и как custom connector перед отправкой (чекбокс в портале).

### Compliance (шаг 9): все семь пунктов можно ставить
Политика каталога соблюдена; используется только свой API; финансовых транзакций нет; медиа ИИ не генерируется; описания инструментов не содержат инструкций для Claude (проверено тестом); данные переписки не собираются; документация публична.

### После подачи
Автоматическая проверка, по умолчанию публикуется как **Community connector** без ожидания. **Подать на Verified отдельно нельзя**: Anthropic сама эскалирует «очень полезные» листинги на Verified-ревью (медленнее; ревьюер вручную вызывает каждый инструмент), заявки и действий от нас не требуется. Что мы можем: чтобы 17 инструментов реально работали на тестовом аккаунте, чтобы документация и политика были на месте, и чтобы коннектором пользовались (ранжирование по использованию). Статус и фидбек: `claude.ai/directory/manage`. Эскалации: `mcp-review@anthropic.com`. Держите Pro-аккаунт Claude активным, пока листинг не стабилизируется (в документации явного ответа нет).

**Обновления после публикации.** Новые инструменты и правки текстов деплоятся как обычно, повторной подачи не нужно. Но список имён инструментов в листинге обновляется через «Edit listing» в портале и проходит одобрение ревьюера: после добавления инструментов зайти в портал и обновить список.

### Перед отправкой: чек-лист владельца
- [ ] Миграции применены на проде (`db:migrate:*`), сервер собран и открывается `https://vaneapp.dev/claude`.
- [ ] Тестовый аккаунт создан по инструкции выше, 17 инструментов вызваны вручную.
- [ ] Иконка Vane (квадрат, PNG) загружена в портал.
- [ ] Email поддержки отвечает; страница `/about#contact` работает.
- [ ] `npm run test:unit` зелёный (в нём `connector-review-unit.mjs`).
- [ ] Тестовый аккаунт ревьюера заполнен (посты, неудачный пост, черновики, сниппеты, медиа, voice) и на нём live-ключ с приватными каналами.
- [ ] `npm run build:assets` выполнен (хэши `?v=` в страницах актуальны).
