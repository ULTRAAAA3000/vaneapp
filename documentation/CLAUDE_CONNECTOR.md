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

MCP prompts (слэш-команды): post, draft, channels, upcoming, recent. Инструмент vane_list_posts читает очередь и историю (в очереди у каждого поста показан `group=<id>`).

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

### Где подавать и кто может
**claude.ai/directory/manage** → «Submit new» → «MCP connector» (то же через Admin settings → Directory → Submissions). Любой платный план Claude (Pro, Max, Team, Enterprise; на Team/Enterprise подаёт Owner). С бесплатного аккаунта подать нельзя. Старая форма через support.claude.com и Console не работает. Актуальные правила Anthropic: `https://claude.com/docs/connectors/building/submission`, критерии ревью: `.../building/review-criteria`, требования к авторизации: `.../building/authentication`.

### Что проверяет ревью (и что у нас)
| Требование каталога | У Vane |
|---|---|
| Чтение и запись в разных инструментах, нет «api_request» | Да: `vane_list_*`, `vane_get_voice`, `vane_best_times`, `vane_analyze_performance` только читают; `vane_create_post`, `vane_create_series`, `vane_cancel_post` только пишут. Ни у кого нет параметров method/path |
| У каждого инструмента `title` и `readOnlyHint` / `destructiveHint` | Да, у всех восьми (у платных `title` теперь и на верхнем уровне). Инструменты записи помечены `destructiveHint: true`: они публикуют на публичные страницы или отменяют посты, поэтому Claude всегда спрашивает перед вызовом |
| Имена до 64 символов | Да (самое длинное `vane_analyze_performance`) |
| Описания только говорят, что делает инструмент; без «always / never / call this first / tell the user» | Переписаны. Тест ищет такие обороты |
| Нет вызова внешнего ПО, нет скрытых и закодированных инструкций, нет рекламы | Да |
| Не «Internal Server Error» без деталей; ошибки подсказывают, что делать | Да: «No such channel: … Connected: …», «text is required.», «channels is required: …», сообщения о квоте и плане |
| Разумный размер ответов | Списки обрезаются (до 20 групп постов), серия до 14 постов |
| Не собирать данные переписки, не читать память и файлы Claude | Да: получаем только аргументы вызова |
| Свой API, домен сервера совпадает с сервисом | `vaneapp.dev/api/v1/mcp` |
| Не переводит деньги, не генерирует изображения, видео, аудио ИИ | Да (картинка только по ссылке `media_url`) |
| OAuth 2.0, DCR, PKCE S256, 401 с `WWW-Authenticate: resource_metadata` | Да (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `/api/oauth/register`, `/api/oauth/token`) |
| Публичная документация | `https://vaneapp.dev/claude` (подключение, инструменты, данные, отключение, проблемы) |
| Политика конфиденциальности с данными, хранением, третьими сторонами, контактом | `https://vaneapp.dev/privacy`, раздел 7 «Claude connector (MCP)» |
| Тестовый аккаунт «со всеми данными» | Создать вручную (см. ниже) |

### Тестовый аккаунт для ревьюера (создать до подачи)
Ревьюеру нужны все восемь инструментов, а платные видны только на платном плане, поэтому аккаунт должен быть платным.
1. Зарегистрировать `reviewer@…` (любая почта, к которой есть доступ), подтвердить почту.
2. В `/admin → Users` выдать аккаунту план **Pro** без оплаты и **без** API add-on: тогда коннектор получит test-ключ, ничего реально не публикуется, и это безопаснее для ревью, а платные инструменты всё равно видны.
3. Подключить 2 тестовых канала (например Telegram-канал и Bluesky-аккаунт, созданные специально для ревью).
4. Запланировать 2–3 поста и отправить хотя бы 5 постов за последние недели, чтобы `vane_analyze_performance`, `vane_best_times` и `vane_list_posts history` возвращали данные.
5. Логин и пароль вводятся только в шаге «Test & launch» портала.
6. Не менять пароль и план, пока идёт ревью.

### Тексты для портала (копировать как есть)
**Name (до 100):** Vane

**Short description (до 200):** Schedule and publish posts to Telegram, Bluesky, Mastodon, Threads, X and more from Claude, and read how your posts perform. Uses your own Vane account.

**Description (до 2000):**
Vane is a multi-channel publishing and scheduling service. This connector lets you work with it from a Claude conversation.

Ask Claude to show the channels you have connected in Vane, schedule a text post (with an optional image link) to one or several of them at the time you give, or right away, and check what is scheduled and what went out, failed or was cancelled.

On a paid Vane plan the connector adds tools that read your own results: facts about which posts did best by network, day, time, length and media, the best free time slots for the coming days, and your saved tone of voice. It can schedule a series of up to 14 posts in one call, with a dry-run preview first.

You sign in with your own Vane account (OAuth 2.0 with PKCE) and press Allow. Vane creates one key called "Claude connector" that you can delete at any time in the dashboard, which ends the connection at once. The connector only posts to channels you have already connected in Vane, and posting tools ask for your confirmation because the posts are public. It cannot read your passwords, billing details or channel credentials, change your plan, or move money, and it does not generate images, video or audio. Vane receives only the arguments of the tool calls; it does not read your Claude conversations, memory or files.

The same plan quota, rate limit and test mode as the Vane API apply. A free Vane account (30 posts) is enough to try it.

**Categories:** Productivity, Marketing, Social media (выбрать 1–5 из имеющихся в портале)

**Documentation URL:** https://vaneapp.dev/claude

**Privacy policy URL:** https://vaneapp.dev/privacy

**Support:** форма на https://vaneapp.dev/about#contact

**Server URL:** https://vaneapp.dev/api/v1/mcp

### Use cases (шаг 4)
- Schedule a post to several social networks from a conversation.
- Check what is scheduled and what already went out.
- (Paid) Learn what works from your own results and plan a week of posts in your voice.
Нужно: аккаунт Vane (бесплатного хватает) и хотя бы один подключённый канал. Читает и пишет.

### Company (шаг 5)
AKERR-SHY s.r.o., Solec 10, 294 02 Kněžmost, Czech Republic, https://vaneapp.dev. Контакт для ревью: почта из `/about#contact`.

### Authentication (шаг 6)
Required. OAuth 2.0, динамическая регистрация клиента (DCR), PKCE S256. Anthropic-held credentials не нужны.

### Data handling (шаг 7)
Own first-party API. Не обрабатываются медицинские данные. Нет спонсируемого контента.

### Test & launch (шаг 8): готовый текст
1. Open Claude → Settings → Connectors → Add custom connector, paste `https://vaneapp.dev/api/v1/mcp`, choose Connect.
2. On the Vane page sign in with the reviewer account (login and password are in the fields above) and press Allow.
3. Ask: "Show my Vane channels." (vane_list_channels)
4. Ask: "What do I have scheduled?" and "What went out lately?" (vane_list_posts, upcoming and history)
5. Ask: "Schedule 'Review test' to Telegram tomorrow at 9:00 UTC." (vane_create_post). Claude asks for confirmation first. The test account uses a test key, so nothing is published.
6. Ask: "How are my posts doing?" (vane_analyze_performance), "When should I post next?" (vane_best_times), "Show my tone of voice" (vane_get_voice).
7. Ask: "Plan three posts about our launch, preview first." then confirm (vane_create_series, dry_run then real).
8. Ask: "Cancel the post 'Review test'." (vane_cancel_post). Claude first shows a preview, then repeats the call with confirm: true after you agree. In test mode the cancel is simulated too.
9. Disconnect: Claude → Settings → Connectors → Vane → Disconnect; or delete the key "Claude connector" in the Vane dashboard → API keys. Reconnecting reuses the same key (no new key per attempt).
Все восемь инструментов вызваны вручную через MCP Inspector и как custom connector перед отправкой (чекбокс в портале).

### Compliance (шаг 9): все семь пунктов можно ставить
Политика каталога соблюдена; используется только свой API; финансовых транзакций нет; медиа ИИ не генерируется; описания инструментов не содержат инструкций для Claude (проверено тестом); данные переписки не собираются; документация публична.

### После подачи
Автоматическая проверка, по умолчанию публикуется как **Community connector** без ожидания; к Verified могут эскалировать (ревьюер вручную пробует каждый инструмент). Статус и фидбек: `claude.ai/directory/manage`. Эскалации: `mcp-review@anthropic.com`. Держите Pro-аккаунт Claude активным, пока листинг не стабилизируется (в документации явного ответа нет).

### Перед отправкой: чек-лист владельца
- [ ] Миграции применены на проде (`db:migrate:*`), сервер собран и открывается `https://vaneapp.dev/claude`.
- [ ] Тестовый аккаунт создан по инструкции выше, все 8 инструментов вызваны вручную.
- [ ] Иконка Vane (квадрат, PNG) загружена в портал.
- [ ] Email поддержки отвечает; страница `/about#contact` работает.
- [ ] `npm run test:unit` зелёный (в нём `connector-review-unit.mjs`).
