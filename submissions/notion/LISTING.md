# Notion: Marketplace (каталог подключений)

**Все тексты** (название, описание, категории, инструкции для ревьюера, ответы по безопасности, технические данные OAuth/MCP) уже готовы в **`NOTION_LISTING_full.md`** в этой папке (копия `documentation/NOTION_LISTING.md`, 40-проверочный тест `scripts/notion-preflight-unit.mjs` проходит). Здесь только то, что изменилось после проверки правил 11.12.2026, и список файлов.

## Файлы для формы
- `logo-512.png`, `logo-1024.png`: логотип, квадрат с прозрачными скруглёнными углами (форма просит логотип и картинки листинга).
- `01-notion-setup-page.png`, `02-sign-in-and-allow.png`: скриншоты 1440×900 (карточка в `/integrations` и страница согласия).
- **Нужен ещё один скриншот из самого Notion** (агент показывает каналы Vane и ставит пост), снять невозможно без вашего воркспейса. Лучше два: список каналов и результат «Schedule …».

## ⚠ Главный риск: форма Marketplace требует публичное подключение (OAuth)
По документации Notion (раздел Marketplace listing, проверено 11.12.2026) в листинг можно привязать **только публичное подключение (public connection) с областью установки «Any workspace»**; внутренние и «выбранные воркспейсы» не принимаются, область потом изменить нельзя. Наш план в `NOTION_LISTING_full.md` подаёт **удалённый MCP-сервер**. В документации не сказано, принимает ли форма MCP-сервер вместо подключения, поэтому есть два пути, **идти можно параллельно**:

**Путь A (быстрый, ничего не пишем).** Подать в форму Technology Partner Program (notion.com/technology-partner-program) с описанием: «Vane has a live remote MCP server (OAuth 2.1 + PKCE, dynamic client registration) that Notion Custom Agents already use as a custom connection. We would like it added to Notion's curated MCP server catalog.» Приложить тексты из `NOTION_LISTING_full.md` раздел 5 и ссылку `https://vaneapp.dev/integrations`. Notion курирует список готовых MCP-серверов для Custom Agents (планы Business/Enterprise).

**Путь B (если форма Marketplace потребует подключение).** В notion.com/my-integrations создать **публичное** подключение «Vane», область **Any workspace**, указать redirect URI, ссылки на политику/условия/поддержку, заполнить Company name, Website, Privacy policy, Terms. Notion сделает проверку безопасности (ответ 5–10 рабочих дней). Что подключение будет *делать*: Vane не читает Notion, поэтому честный минимум это «вход через Notion + создание страницы в воркспейсе» (например, база «Vane content calendar»), либо чтение базы-календаря для постановки постов (это новая разработка, ~день работы: скажи, сделаю). **Без реальной функции Notion отклонит по критерию качества.** Решать вам.

## Порядок
1. Прогнать раздел 3 из `NOTION_LISTING_full.md` (проверка в живом Notion, 10 минут, включая скриншот).
2. Создать тестовый аккаунт `review-notion@vaneapp.dev` (раздел 4).
3. Открыть developers.notion.com → Listings → Connections → новая заявка, вставить тексты; если форма просит connection, выбирать путь B.
4. Параллельно отправить форму Technology Partner Program (путь A).
5. Ответ ждать 5–10 рабочих дней. Причины отказа обычно: бренд/торговая марка, качество, базовые критерии. Название «Vane» не содержит слова Notion, это правильно.
