# Make: каталог приложений

Подача: в кабинете Make → **Apps (Custom apps) → ваше приложение → Publish**, затем **Request review**. Publish **нельзя отменить**, после него нельзя удалить модули/подключения, поэтому сначала сценарии и чистка.

## Что в папке
- `vane-make-app-source.zip`: исходники приложения (`makecomapp.json`, модули `cancelPost`, `createPost`, `getPost`, `listChannels`, `listPosts`, `makeApiCall`, `watchPosts`, connection `vane-key`, webhook `vane-posts`, RPC). Пошаговый ввод в кабинет: `documentation/MAKE_SETUP.md`.
- `logo-512.png`: **прозрачный** квадрат 512×512 (старый логотип был чёрным квадратом без прозрачности; заменён и в `integrations/make/`).

## Тексты
**Name:** Vane  **Label (в модулях):** Vane  **Theme color:** `#0a0a0b`
**Category:** Marketing (Social Media)
**Description (short):** Schedule and publish social media posts to Telegram, Bluesky, Mastodon, Discord, Slack and more.
**Description (long):** Vane is a social media scheduler. Connect your channels once, then create, list, cancel and watch posts from your scenarios. Publish a post right away or at a time you choose, read what is scheduled or sent, and react when a post is published or fails.
**Support URL / email:** https://vaneapp.dev/developers · info.vaneapp@gmail.com
**Documentation URL:** https://vaneapp.dev/developers
**Privacy / Terms:** https://vaneapp.dev/privacy · https://vaneapp.dev/terms
**Connection:** «Vane API key» (`cpost_live_…`; тестовый `cpost_test_…` проверяет без публикации). Где взять: the API keys page of the Vane dashboard.

## Обязательные проверки Make (по официальному списку, статус из репозитория)
| Требование | Состояние |
|---|---|
| Приложение для этого сервиса в Make ещё не существует | ✅ перед подачей **поискать «Vane» в каталоге Make** |
| Base и Connection: ключ очищается (sanitize), ошибки обрабатываются, используется адрес собственного API | ✅ |
| Тест подключения (`GET /api/v1/…`): верный ключ проходит, неверный даёт ошибку | ✅ проверить вручную обоими ключами |
| Названия и описания модулей, универсальный модуль | ✅ `Make an API call` |
| Output interface у модулей, даты в формате ISO | ✅ |
| `limit` и пагинация в поисковых/trigger/RPC-модулях | ✅ |

## Тестовые сценарии (сделать и прогнать **прямо перед** заявкой)
1. Сценарий A (по одному модулю в маршрутах): `List channels` → `Create a post` (с `cpost_test_` ключом, ничего не публикуется) → `Get a post` → `Cancel a post`; `Search posts` и `List channels` стоят **в конце отдельных маршрутов**.
2. Сценарий B: `Watch posts` (instant-триггер) → любой модуль. Webhook-сценарий не должен зависеть от вебхука другого приложения, запустить через Run once и публикацию тестового поста.
3. Сценарий C: `Make an API call` (`/v1/channels`).
4. Сценарий D: **намеренная ошибка** (неверный id поста в `Get a post`), в логе виден ответ об ошибке.
5. Пагинация видна в логе (`Search posts` с `limit` и лимит меньше числа постов).
6. В сценариях и логах **нет личных данных**: использовать только тестовый аккаунт и тестовый канал.
Вся «Make API call»-проверка и один сценарий со **всеми** модулями вместе тоже нужны.

## Перед Publish
- Удалить тестовые модули и тестовые подключения (после Publish удалить нельзя).
- Проверить, что в `makecomapp.json` нет лишних/черновых модулей.
- Нажать **Publish**, затем в Modules включить видимость, затем **Request review** и вставить заметки ниже.

## Заметки для ревьюера (в форму)
> Vane is a social media scheduler (https://vaneapp.dev). Authentication is an API key (Vane has no per-user OAuth for third-party apps). Keys starting with `cpost_test_` run every check and publish nothing; keys starting with `cpost_live_` publish. Test account: <логин/пароль заполнить в форме>, with one test channel. API reference: https://vaneapp.dev/developers (OpenAPI: https://vaneapp.dev/vane-openapi.json). Test scenarios are attached in the app's scenario list.

После одобрения поддержка, баги и проверка API раз в полгода на вас; изменения идут новой версией.
