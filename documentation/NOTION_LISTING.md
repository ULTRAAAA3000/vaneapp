# Vane в каталоге Notion (Marketplace): всё для подачи

Цель: чтобы Vane подключался в Notion из каталога в пару кликов, без ручного «Add custom MCP server» и без предупреждения Notion о непроверенном сервере.

Что подаём: **существующий удалённый MCP-сервер Vane** `https://vaneapp.dev/api/v1/mcp` (OAuth 2.1, он уже работает в Claude и в Notion как кастомное подключение). Новой интеграции через Notion API здесь нет. Если Notion потребует именно такую, это отдельная задача (см. «Если откажут»).

> Важно: форма подачи Notion открывается только под аккаунтом разработчика, и я не видел её поля вживую. Всё ниже собрано по публичной документации Notion (ссылки в конце) и по нашему коду. Названия полей в портале могут отличаться, текст из этого файла подходит под любые.

---

## 1. Где подавать

Портал разработчиков Notion → **Listings → Connections → Start a new connection listing** → черновик → **Submit**. Дальше ревью командой Notion (проверка безопасности и конфиденциальности входит в неё).

Запасной и параллельный путь: форма **Technology Partner Program** (notion.com/technology-partner-program), в ней нужен уже работающий публичный продукт.

Что нужно от тебя как владельца:

| ☐ | Шаг |
|---|---|
| ☐ | Аккаунт Notion с доступом к порталу разработчиков (notion.com/my-integrations) и воркспейс, где можно включить кастомные MCP-серверы |
| ☐ | **Один раз проверить подключение в живом Notion** (раздел 3): мы проверили всю цепочку кодом, но на настоящем Notion её ещё не прогоняли |
| ☐ | Создать тестовый аккаунт для ревьюера (раздел 4) |
| ☐ | Убедиться, что `info.vaneapp@gmail.com` принимает почту: этот адрес указан в наших документах для партнёров, а на сайте публично не показан |
| ☐ | Снять 1–2 скриншота внутри Notion (агент пользуется Vane): их я снять не могу |
| ☐ | Отправить заявку в портале и вставить тексты из раздела 5 |

---

## 2. Что уже проверено (автоматически, тест `scripts/notion-preflight-unit.mjs`, 40 проверок)

Тест проходит весь путь подключения Notion-агента на настоящем коде и настоящей схеме БД:

- **Без токена** MCP отвечает `401` с `WWW-Authenticate: Bearer resource_metadata=…`, который ведёт на метаданные.
- **Метаданные**: `/.well-known/oauth-protected-resource` (и вариант с путём, RFC 9728) и `/.well-known/oauth-authorization-server`: три адреса на нашем хосте, только `code` + PKCE `S256`, публичные клиенты, `refresh_token`, CORS.
- **Регистрация клиента** (RFC 7591): Notion регистрируется сам, `201` и `client_id`. Не принимаются: http-адреса (кроме localhost) и клиенты с секретом.
- **Вход и согласие** `/connect`: незарегистрированный адрес возврата отклоняется, PKCE `plain` отклоняется, после Allow браузер возвращается в Notion с кодом и тем же `state`. Создаётся один ключ «Notion connector», в статистике он идёт как Notion.
- **Токены**: access на 1 час, refresh с ротацией; в базе только хэши. Неверный verifier, повторный код, чужой `client_id` отклоняются.
- **Утечка**: повтор старого refresh-токена обрывает весь grant (новый access тоже перестаёт работать).
- **MCP-инструменты** с токеном: `initialize`, `tools/list`, `tools/call`, `prompts/list`. У каждого инструмента есть `title`, описание, схема и аннотации `readOnlyHint` / `destructiveHint`; инструменты записи (постановка постов в расписание) помечены `destructiveHint: true`, потому что публикуют на публичные страницы, поэтому агент всегда спрашивает перед вызовом; остальные только читают.
- **Повторное подключение** использует тот же ключ. Отзыв ключа в дашборде сразу закрывает доступ.

Страницы, которые увидит ревьюер: `/privacy` (раздел 7 теперь называет Notion и Obsidian и говорит, что Vane **не читает воркспейс Notion**), `/terms`, `/security`, `/data-deletion`, `/integrations` (карточка Notion), страница согласия `/connect`.

---

## 3. Проверка в живом Notion (сделать один раз до подачи)

1. Notion → Settings → Connections: включить кастомные MCP-серверы (нужен админ воркспейса).
2. Открыть агента (Custom Agent) → Add connection → Custom MCP → вставить `https://vaneapp.dev/api/v1/mcp`.
3. Должна открыться страница `vaneapp.dev/connect` («Connect Notion to Vane»). Войти в Vane и нажать **Allow**.
4. Попросить агента: «Show my Vane channels», затем «Schedule “Hello” to <канал> tomorrow at 9:00».
5. Записать, что показал Notion (предупреждение «not reviewed», список инструментов, ошибки) и прислать мне. Это самое ценное, что можно сделать до подачи: если что-то не так, это будет видно именно здесь.

---

## 4. Тестовый аккаунт для ревьюера

Создать в Vane отдельный аккаунт `notion-review@…`:

- план: любой (на Free Trial доступно 30 постов в сумме и три инструмента);
- один подключённый **тестовый канал** (например, тестовый Telegram-канал), в который можно безопасно публиковать;
- логин и пароль вводятся только в портале Notion (их видят ревьюеры).

---

## 5. Тексты для заявки (English: вставлять как есть)

**Name**
Vane

**Tagline** (short)
Schedule posts to Telegram, Bluesky, Mastodon, LinkedIn and more from your Notion content calendar.

**Description**
Keep your content calendar in Notion and let your Notion agent publish it. Tell the agent “schedule every row marked Ready” and it shows you each post, the channels and the time, waits for your yes, then schedules it through Vane.

Vane connects to the social networks you already use. The connector lets the agent see which channels you have connected, list your scheduled and recent posts, and schedule new posts. On paid plans it can also read how your posts performed, find the best times to post, learn your tone of voice and plan a whole series. Nothing goes out without your approval in the conversation.

Vane does not read your Notion workspace. It only receives what the agent sends in a tool call (for example the text and the time of a post).

**Categories** (pick what the portal offers): Social media, Marketing, Productivity.

**How it works / setup**
1. Add Vane to your Notion agent and press Allow on the Vane page.
2. Ask the agent to schedule a post or a whole batch from your calendar.
3. To disconnect, revoke the “Notion connector” key in the Vane dashboard (API keys). The access ends at once.

**What the connector can do (tools)**

| Tool | What it does | Reads / writes |
|---|---|---|
| `vane_list_channels` | List the channels you connected | read only |
| `vane_list_posts` | List scheduled and recent posts | read only |
| `vane_create_post` | Schedule a post to one or more channels | writes (schedules a post) |
| `vane_analyze_performance` *(paid plans)* | Read your results and say what works | read only |
| `vane_best_times` *(paid plans)* | Best times to post | read only |
| `vane_get_voice` *(paid plans)* | Your tone of voice | read only |
| `vane_create_series` *(paid plans)* | Schedule a series of posts | writes (schedules posts) |

No tool deletes anything. Prompts: `post`, `draft`, `channels`, `upcoming`, `recent` (and `analyze`, `series` on paid plans).

**Example prompts**
- “Show my Vane channels.”
- “Schedule ‘We open at 9 tomorrow’ to Telegram and Bluesky for tomorrow at 9:00.”
- “Go through the rows of my content calendar marked Ready and schedule them, showing me each one first.”
- “What did I post this week and did anything fail?”

**Requirements for the user**
A free Vane account (Free Trial: 30 posts in total) and at least one connected channel. A Notion workspace where custom connections or MCP servers are allowed.

**Links**
- Website: https://vaneapp.dev
- Documentation / setup: https://vaneapp.dev/integrations
- Privacy policy: https://vaneapp.dev/privacy
- Terms: https://vaneapp.dev/terms
- Security: https://vaneapp.dev/security
- Data deletion: https://vaneapp.dev/data-deletion
- Support: info.vaneapp@gmail.com *(confirm it is monitored)*

**Company**
AKERR-SHY s.r.o., Solec 10, 294 02 Kněžmost, Czech Republic (IČO 04346360). Product: Vane (vaneapp.dev).

**Technical details** (for the connection step)
- MCP server URL: `https://vaneapp.dev/api/v1/mcp` (Streamable HTTP, JSON responses; the server never pushes, so `GET` answers 405)
- Authorization: OAuth 2.1 authorization code with PKCE (S256), dynamic client registration (RFC 7591), public clients
- Discovery: `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`
- Authorization page: `https://vaneapp.dev/connect`; token endpoint: `https://vaneapp.dev/api/oauth/token`; registration: `https://vaneapp.dev/api/oauth/register`
- Tokens: access token 1 hour; refresh token 90 days, single use with rotation
- Scope: `vane`

---

## 6. Для ревьюера: как проверить (English, вставить в поле «Test instructions»)

1. Sign in with the test account (login and password are in the form).
2. In a Notion Custom Agent choose Add connection → Custom MCP and enter `https://vaneapp.dev/api/v1/mcp`.
3. Vane’s page “Connect Notion to Vane” opens. Press **Allow**. (The “Use one of my own API keys” option is optional.)
4. Ask the agent: “Show my Vane channels.” It lists the test channel.
5. Ask: “Schedule ‘Hello from Notion’ to the test channel tomorrow at 9:00.” The post appears in the Vane dashboard under scheduled posts.
6. To disconnect: Vane dashboard → API keys → revoke “Notion connector”. The agent can no longer use Vane.

Every tool was tried by hand through MCP and as a custom connection in a real agent *(подтверди этот пункт после проверки в разделе 3)*.

---

## 7. Ответы на вопросы про безопасность и данные

- **Какие данные получает Vane из Notion?** Никакие сами по себе. Vane не обращается к воркспейсу Notion; он получает только то, что агент передаёт в вызове инструмента (текст и время поста, каналы).
- **Что получает Notion от Vane?** Список подключённых каналов, статус постов и посты, которые агент создал. Пароли, платёжные данные и учётные данные каналов агенту недоступны.
- **Где хранятся токены?** Только хэши (access и refresh). Код авторизации одноразовый и живёт недолго. Ключ, на котором работает подключение, хранится только как хэш.
- **Утечка токена?** Повторное использование кода или refresh-токена обрывает весь grant. Пользователь в любой момент отзывает ключ «Notion connector» в дашборде.
- **Лимиты и защита:** вход на `/connect` (20 попыток в час на человека) и выдача токенов (60 запросов за 10 минут с адреса) ограничены по частоте; подключение работает на ключе и подчиняется квотам плана. Если в плане нет API, ключ создаётся тестовым и ничего не публикует.
- **Удаление данных:** https://vaneapp.dev/data-deletion.
- **Юрисдикция:** AKERR-SHY s.r.o., Чехия, GDPR (политика на /privacy).

---

## 8. Файлы для заявки

В папке `integrations/notion/`:

- `icon-512.png`, `icon-1024.png`: значок (квадрат с логотипом Vane, как в приложении);
- `screenshots/01-notion-setup-page.png`: карточка Notion на странице интеграций;
- `screenshots/02-sign-in-and-allow.png`: страница согласия «Connect Notion to Vane».

Размеры и формат, которых требует портал, смотри в его форме; при необходимости пересоберу.
Текст «как подключить и какие инструкции вставить агенту» (готовый промпт для агента и пример базы «контент-календарь») уже лежит в `integrations/notion/README.md`: его можно приложить к заявке как материал для пользователей.
**Не хватает** (снимаются только в Notion): скриншот агента, который пользуется Vane (вопрос про каналы и постановка поста).

---

## 9. Если откажут или попросят другое

1. Прочитать причину. Частые: нужен лучше описанный сценарий, видео или скриншоты из самого Notion, статус «не прошёл проверку безопасности».
2. Если Notion хочет **интеграцию через Notion API** (Vane сам читает контент-календарь из базы Notion), это отдельная работа: публичное подключение Notion с OAuth, чтение базы, сопоставление колонок с постами. Скажи, и я это спланирую.
3. В любом случае подключение как кастомный MCP остаётся рабочим: инструкция на `/integrations`.

---

## Источники

- Публикация в Marketplace: https://developers.notion.com/guides/connections-and-tokens/public-integrations/marketplace-listing
- Галерея интеграций и требования: https://developers.notion.com/guides/get-started/publishing-integrations-to-notions-integration-gallery
- Technology Partner Program: https://www.notion.com/technology-partner-program
- MCP-подключения для Custom Agents: https://www.notion.com/help/mcp-connections-for-custom-agents
- Наше подключение Claude и общая схема OAuth: `documentation/CLAUDE_CONNECTOR.md`
