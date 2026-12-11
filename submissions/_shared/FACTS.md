# Общие данные Vane для всех форм (копировать отсюда)

## Продукт и компания
| Поле | Значение |
|---|---|
| Название | **Vane** (в каталогах без слов «app», «integration», без «.dev») |
| Сайт | https://vaneapp.dev |
| Компания | AKERR-SHY s.r.o., Solec 10, 294 02 Kněžmost, Czech Republic (IČO 04346360) |
| Политика конфиденциальности | https://vaneapp.dev/privacy |
| Условия | https://vaneapp.dev/terms |
| Безопасность | https://vaneapp.dev/security |
| Удаление данных | https://vaneapp.dev/data-deletion |
| Документация API | https://vaneapp.dev/developers |
| OpenAPI-спецификация | https://vaneapp.dev/vane-openapi.json |
| Страница интеграций | https://vaneapp.dev/integrations |
| Страница WordPress | https://vaneapp.dev/wordpress |
| Тарифы | https://vaneapp.dev/pricing |
| Список сетей | https://vaneapp.dev/networks |
| Поддержка | support@vaneapp.dev ⚠ **ящик надо завести и проверить, что он принимает почту; на сайте его нигде нет** |
| API base | https://vaneapp.dev/api/v1 |
| Авторизация API | API-ключ (`Authorization: Bearer …`). `cpost_test_…` проверяет всё и ничего не публикует, `cpost_live_…` публикует (нужен тариф с доступом к API) |
| Бесплатный старт | Free Trial: 30 постов всего (подтверждено в документации Notion-подачи) |
| Цвет бренда | `#0a0a0b` (чёрный), логотип белый на чёрном скруглённом квадрате |

## Короткие описания (английский)
- **≈90 знаков:** Schedule and publish social media posts to Telegram, Bluesky, Mastodon, Discord, Slack and more.
- **≤140:** Vane is a social media scheduler: write once, pick your channels, and publish now or at the time you choose.
- **≤250 (Obsidian-стиль, без «This is a plugin», с точкой в конце):** Post or schedule the open note, or the selected text, to the channels you connected in Vane, such as Telegram, Bluesky, Mastodon, Discord and Slack.
- **Длинное (для Make/Zapier/Notion):**
  Vane is a social media scheduler. You connect your channels once (Telegram, Bluesky, Mastodon, Discord, Slack and more), write a post, and publish it right away or at the time you choose. Vane keeps a queue, retries failures, and tells you what went out and what did not. Developers can do the same through a public REST API with API keys, webhooks for published and failed posts, and a remote MCP server for AI assistants.

## Ключевые слова / теги
social media, scheduler, cross-post, publishing, automation, telegram, bluesky, mastodon, discord, content calendar

## Что не надо обещать в текстах
- В кодовой базе есть и более широкий список сетей (Facebook, Instagram, LinkedIn, Threads, YouTube, Reddit…), но набор доступных каналов и их статус меняется: любое конкретное имя сверять со страницей https://vaneapp.dev/networks в день подачи. Фраза «Telegram, Bluesky, Mastodon, Discord, Slack and more» безопасна всегда. X/Twitter в Vane нет, не писать.
- Не писать «free forever»: бесплатный старт это Free Trial (30 постов), дальше платные планы.
- Не использовать слова «Zapier», «Make», «WordPress», «Obsidian», «Notion» в названии продукта (правила каталогов).

## Тестовый аккаунт для ревьюеров (один на все каталоги, где он нужен)
Создать в Vane (план выдать в `/admin`): 
- Zapier требует адрес **integration-testing@zapier.com**, без срока действия, платные функции включены, без trial-ограничений, пароль можно менять.
- Для остальных ревьюеров (Notion, Make) создать отдельные аккаунты вида `review-<каталог>@vaneapp.dev`, чтобы не делить пароль.
- В каждом: тариф с доступом к API (`apiAccess: 1`), один тестовый канал (тестовый Telegram-канал), один ключ `cpost_live_…` и один `cpost_test_…`.
- Логины и пароли пишутся **только в формах каталогов**, не в репозиторий.

## Скриншоты, которые нужны почти везде
Снять 1440×900 (светлая или тёмная тема, одна на все): дашборд с очередью постов, окно создания поста с выбором каналов, страница API-ключей, страница интеграций `/integrations`. Для каждого каталога ниже указано, какие именно нужны.
