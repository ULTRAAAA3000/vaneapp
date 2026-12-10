# Cowork — план реализации (закрытое превью)

Источник идеи: [`future/cowork.md`](future/cowork.md). Этот файл — как мы это строим. Старый `COWORK_AND_AGENCY_PLAN.md` устарел.

## Решения владельца

| Вопрос | Решение |
|---|---|
| Где живут данные | Внутри аккаунта владельца: во всех нужных таблицах nullable `workspace_id`, без отдельной «организации». |
| Кто утверждает | Только владелец и клиент по ссылке. Редактор утвердить не может. |
| Публичность | Не показываем. Виден только владельцу и тестерам из списка исключений (admin → Modules → Exceptions). |
| Отношение к другим планам | Отдельный план (путь A) со своими квотами. При апгрейде — разовый зачёт остатка оплаченного периода. |

## Закрытый режим

Cowork — модуль `cowork` с флагом `preview` (`functions/api/lib/modules.ts`).

- Для всех он **выключен**, пока админ не включит его в Modules. Настройка `modules_on` хранит список открытых превью-модулей.
- Аккаунты из списка исключений видят его всегда (`/api/modules` отдаёт им `off: []`).
- Вкладка Team в дашборде имеет `data-module-hide`: у остальных её нет вообще (без «Soon»).
- Все `/api/cowork/*` закрыты middleware (`moduleOfPath`) — 503 для чужих.
- Страница `/approve` не индексируется, ссылок на неё нигде нет.

Выкатка в публичный доступ = один переключатель в admin → Modules + включение плана `cowork` (is_public, is_active) в admin → Plans.

## Модель данных

Этап 2 (сделано): `workspaces`, `workspace_members`, `workspace_invites` (миграция `0023-cowork-workspaces.sql`, `npm run db:migrate:cowork`). Колонка `workspace_id` в `posts`, `post_drafts`, `rules`, `links`, `media_assets`, `snippets` добавляется на тех этапах, где она начинает использоваться (3 и 5). Остальное ниже — этапы 3–5.

- `workspaces(id, owner_id, name, created_at)` — по одному на владельца с планом Cowork.
- `workspace_members(workspace_id, user_id, role, added_at)`, роли `owner | editor | viewer`.
- `workspace_invites(token_hash, workspace_id, email, role, expires_at)`.
- `workspace_id` (nullable) в `posts`, `post_drafts`, `rules`, `links`, `media_assets`, `snippets`.
- `post_approvals(post_id, status, requested_by, decided_by, decided_at)` — статусы `draft → in_review → approved → scheduled`, плюс `returned`.
- `post_comments(id, post_id, author_id | link_id, body, created_at)`.
- `approval_links(token_hash, workspace_id, post_ids, label, expires_at, revoked_at)` — токен хранится только хэшем.

## Роли

| Действие | owner | editor | viewer |
|---|---|---|---|
| Видеть посты и ленту | да | да | да |
| Создавать/править черновики | да | да | нет |
| Отправить на согласование | да | да | нет |
| Утвердить и запланировать | да | нет | нет |
| Участники, ссылки, план | да | нет | нет |
| Комментировать | да | да | да |

Редактор не может поставить пост в расписание без утверждения (проверка на сервере в `posts/schedule`, а не только в интерфейсе).

## Согласование по ссылке

- Клиент открывает `/approve#<токен>` без регистрации. Токен в hash не попадает в логи сервера и Referer.
- Два действия: «Approve» и «Return with comment». Комментарий обязателен при возврате.
- Токен: 32 случайных байта, в базе только SHA-256, срок жизни по умолчанию 14 дней, отзыв владельцем в один клик, лимит попыток на IP.
- Ссылка даёт доступ только к постам, перечисленным в `approval_links`, и только к действиям утверждения/комментария.

## Квоты и цена (путь A)

Из `future/cowork.md`: от $35.99/мес, 5 мест включено (владелец + 4), дополнительное место $4.99, максимум 10; общий пул ≈ 3 000 постов в месяц. Строка плана `cowork` лежит в `schema.sql` скрытой (`is_public 0`, `is_active 0`). Остальные аддоны покупаются отдельно, как для Pro.
Апгрейд с платного плана: остаток оплаченного периода зачитывается один раз через `fulfillOrder`.

## Этапы

1. **Превью (сделано здесь):** закрытый модуль, вкладка Team на демо-данных, страница `/approve` на демо-данных, скрытая строка плана, тесты.
2. **Рабочие пространства и роли (сделано):** таблицы, приглашения по ссылке (токен в `#fragment`, в базе только хэш, принять может только аккаунт с этим e-mail, 7 дней), `requireWorkspace(request, env, action)` и матрица прав `can(role, action)`, 5 мест включено, до 10 с доп. местами (приглашения занимают место), API `/api/cowork/workspace|members|invites`, блок участников во вкладке Team. Приглашённый тестер пока тоже должен быть в списке исключений. Тест `scripts/cowork-workspace-unit.mjs`.
3. **Согласование и комментарии (сделано):** элемент рабочего пространства (`workspace_items`) — это не пост, а предложение. Статусы draft → review → approved → scheduled, плюс returned (возврат только с комментарием). Утверждает и ставит в расписание только владелец, и пост создаётся в его аккаунте теми же проверками, что любой пост (каналы, лимиты, квота). У редактора нет пути к таблице `posts`, поэтому запрет «без утверждения» держится на сервере. Правка запрещена в review/approved/scheduled (сначала «Withdraw»). Комментарии (`workspace_comments`, пишут все, включая viewer) и журнал (`workspace_log`). API `/api/cowork/items|comments`, миграция `0024-cowork-approval.sql` (`npm run db:migrate:cowork-approval`), тест `scripts/cowork-approval-unit.mjs`. Колонка `workspace_id` в `posts` и др. не понадобилась.
4. Ссылка для клиента: `approval_links`, настоящая `/approve`.
5. Общая библиотека: медиа, сниппеты, хэштеги.
6. Уведомления (Telegram/e-mail), командный календарь, недельный отчёт, права по каналам.

## Тесты

`scripts/cowork-preview-unit.mjs`, `scripts/cowork-workspace-unit.mjs` и `scripts/cowork-approval-unit.mjs`: превью закрыто для публики и открыто исключениям; `setModule` переключает `modules_on`; план скрыт; вкладка/страница на месте и без токенов в коде; `/approve` под noindex.
