# Приложение-лента: что уже сделано

Идея и решения: [future/feed-app.md](future/feed-app.md). Здесь только то, что уже в коде, по частям.

## Часть 1: основа PWA
Лента на `feed.vaneapp.dev` устанавливается как приложение (Chrome «Установить», позже обёртка для Google Play).
- `public/feed.webmanifest`: имя, `start_url` и `scope` `/`, режим `standalone`, цвета `#05060a`, иконки.
- `public/icons/`: `icon-192.png`, `icon-512.png`, `maskable-512.png` (сделаны из `favicon.svg` на фоне `#0a0a0b`; maskable с запасом по краям).
- `public/sw.js`: service worker. Кэширует только статику (`/assets`, `/icons`, favicon), страницы всегда берёт из сети (в них состояние входа),
  при потере сети показывает `public/offline.html`. Не трогает `/api/*`, другие хосты и всё, кроме GET. Чтобы сбросить старые копии, поднять `VERSION`.
- `public/assets/pwa.js`: регистрирует `/sw.js` (подключён в `feed.html`, где CSP не разрешает inline-скрипты).
- `public/_headers`: `sw.js` без кэша браузера, тип у манифеста.
- Тест: `scripts/pwa-unit.mjs` (манифест, иконки, заголовки, поведение service worker на подставном кэше и fetch).

Следующие части (порядок в future/feed-app.md): правило видимости «только лента», вкладка Following, блокировка и жалобы в интерфейсе ленты,
удаление аккаунта, композер в ленте, регистрация из приложения, push-уведомления, обёртка и сборка из GitHub.
