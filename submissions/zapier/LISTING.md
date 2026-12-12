# Zapier: каталог приложений

Приложение уже создано: **app id 248993**, версия 1.1.0 (`integrations/zapier`), триггеры `New Published Post`, `New Failed Post` и скрытые вспомогательные, действие `Create Social Post`. Подача: developer.zapier.com → приложение → **Publish**.

## Что в папке
- `logo-256.png`: **прозрачный** PNG 256×256 (старый был чёрным квадратом без альфа-канала; требование Zapier: квадрат, прозрачный фон, не меньше 256). Тот же файл заменён в `integrations/zapier/`. Загрузить в Settings.

## Требования Zapier (проверено 11.12.2026) и состояние
| Требование | Состояние |
|---|---|
| Приложение публичное, продакшен-адреса, HTTPS, документированный API | ✅ `https://vaneapp.dev/developers` |
| Каждый триггер/действие проверен рабочим **Classic Zap** (включён, минимум 1 успешный запуск, не удалять) | ⏳ вы: см. ниже |
| **Минимум 3 пользователя с живыми Zap'ами** на нашем приложении (страница мониторинга в кабинете) | ⏳ вы: **раньше этого пункта не было в наших документах** |
| Название = бренд, без «app», «integration», домена, «™» | ✅ «Vane» |
| Описание начинается с «Vane is a…», без слова Zapier | ✅ |
| Логотип: квадрат, прозрачный PNG, ≥256 | ✅ новый файл |
| Цвет бренда, категория, аудитория (Intended Audience) и роль | см. ниже |
| Тестовый аккаунт `integration-testing@zapier.com`, бессрочный, платные функции включены | ⏳ создать |
| Минимум один админ-участник с почтой на домене приложения (`@vaneapp.dev`) | ⏳ создать ящик и пригласить |
| Все Errors и Publishing Tasks на странице Validate закрыты | ⏳ запустить Run Validation |

## Тексты
**Name:** Vane
**Description:** Vane is a social media scheduler that publishes your posts to Telegram, Bluesky, Mastodon, Discord, Slack and more.
**Homepage:** https://vaneapp.dev
**Category:** Social Media Accounts  **Brand color:** `#0a0a0b`
**Intended audience:** Public (everyone)
**Support email:** info.vaneapp@gmail.com  **Privacy policy:** https://vaneapp.dev/privacy
**Auth:** API key (Zapier: Custom). Подсказка для поля: «Create a key on the API keys page of the Vane dashboard. Use a key starting with `cpost_live_` to publish, or `cpost_test_` to try without posting.»

**Заметки для ревьюера (Publishing request notes):**
> Vane is a social media scheduler (https://vaneapp.dev). Authentication is an API key because Vane has no per-user OAuth for third-party apps. Keys starting with `cpost_test_` check every call and post nothing, keys starting with `cpost_live_` publish for real. The test account integration-testing@zapier.com has a plan with API access and one test channel. Triggers use REST hooks (subscribe/unsubscribe), so there are no static webhooks. API reference: https://vaneapp.dev/developers.

## Порядок действий
1. Создать ящик `info.vaneapp@gmail.com` и личный `@vaneapp.dev` для участника команды Zapier.
2. Создать в Vane аккаунт `integration-testing@zapier.com`, выдать тариф с API без срока и с платными функциями, подключить тестовый Telegram-канал, выпустить live-ключ.
3. Запустить workflow **Zapier → push** (или `cd integrations/zapier && npx zapier-platform push`), затем **Run Validation**.
4. Собрать по Zap'у на каждый шаг: `New Published Post` → любое действие, `New Failed Post`, `Create Social Post`; включить, получить успешные запуски, **не удалять**.
5. **Набрать 3 пользователей с живыми Zap'ами**: это ваши знакомые/клиенты, которые поставят Vane в Zapier в режиме приглашения (кнопка Invite users на странице приложения). Без этого Zapier заявку не рассматривает.
6. Settings: логотип, описание, категория, цвет, аудитория; Publish → Submit for Review. Ответ около недели, затем публичная бета.
