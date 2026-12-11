# Контент-разведка: от отчёта к рекомендациям, которые можно выполнить в один клик

Статус: план. Строим первой из двух идей (вторая, «цепочки жизни контента», опирается на эту).
Решение 10.12.2026: функции делятся по аудитории. **Pro, вкладка аналитики** — всё, что нужно одному автору или соло-основателю. **Cowork** — то, что имеет смысл только для команды, маркетологов и агентств: клиенты, согласование, роли, цели. Ядро расчётов общее.
Связано: [ANALYTICS_PLAN.md](ANALYTICS_PLAN.md), [CLAUDE_CONNECTOR.md](CLAUDE_CONNECTOR.md), [COWORK_IMPLEMENTATION.md](COWORK_IMPLEMENTATION.md).

## Идея в одной фразе

Аналитика соцсетей почти везде заканчивается графиком. Мы делаем цикл **измерили → объяснили → предложили → выполнили → проверили**, и последние три шага происходят внутри Vane и в Claude, а не в голове у пользователя. Главный козырь Vane в том, что планировщик и данные лежат в одном месте: вывод «в 9 утра с картинкой работает лучше» можно сразу превратить в запланированные посты и проверить, подтвердился ли он.

## Что есть сейчас и где слабые места

Есть: `post_metrics` (4 замера на пост: 1 ч, 1 день, 7 дней, 30 дней), `channel_followers` (по дням), `lib/mcppro.ts` (`analyze`, `loadPerformance`, `planSeriesTimes`), MCP-инструменты `vane_analyze_performance`, `vane_best_times`, `vane_get_voice`, `vane_create_series`, крон-воркер и отчёты.

Слабые места, которые надо исправить первыми, иначе рекомендации будут врать:

1. **Сравнение разного возраста.** `loadPerformance` берёт последний доступный замер. Пост недельной давности (замер 7 дней) сравнивается с постом часовой давности (замер 1 час). Сравнивать можно только замеры одной стадии.
2. **UTC вместо часового пояса пользователя.** Дни недели и слоты считаются в UTC. Для Киева это сдвиг на 2–3 часа, и «лучший слот» может уехать на соседний.
3. **Один виральный пост искажает среднее.** Нужны медиана и сравнение с базовой линией канала.
4. **Метрики есть не у всех сетей.** `METRIC_PLATFORMS` = Bluesky, Mastodon, DEV. Telegram даёт только подписчиков. Выводы по остальным сетям надо честно помечать как «данных нет».
5. **Нет признаков поста** кроме длины и медиа: тип захода, ссылка, хэштеги, вопрос, тема.

## Модель данных вывода: «инсайт»

Всё, что показывается пользователю, это объект с доказательствами, а не абзац текста.

```
Insight {
  kind        timing | format | topic | cadence | repackage | evergreen | gap | fatigue
  claim       "Посты с картинкой получают на 38% больше реакций"
  lift        +0.38            относительно базовой линии канала
  n           {with: 11, without: 19}
  confidence  low | medium | high      считается, не придумывается
  evidence    [post_id, …]     клик показывает сами посты
  action      {type, payload}  что можно сделать одной кнопкой
}
```

Правило честности как часть продукта: инсайт показывается, только если прошёл порог по выборке и по размеру эффекта. При малых данных пользователь видит «Пока мало данных: 5 постов с замерами, нужно около 8–12» и прогресс до порога. Вместо слабого вывода показываем, чего не хватает.

## Слой 1. Данные (почти бесплатно, без ИИ)

- **Нормализация к базовой линии канала.** Оценка поста = реакции стадии «1 день» делить на медиану реакций канала за последние N постов (не среднее). Если есть просмотры, считаем долю реакций от просмотров; если нет, делим на число подписчиков из `channel_followers`.
- **Сравнение по одной стадии** (канонически стадия 2 = сутки; недавние посты без неё в сравнение не идут).
- **Часовой пояс пользователя** (`users.timezone`) для дня и часа.
- **Признаки поста** считаются правилами, без ИИ: длина, медиа, ссылка, число хэштегов, вопрос, число/список в начале, эмодзи, тип захода (вопрос, число, утверждение, цитата), язык, позиция в серии. Тема: по хэштегам и ключевым словам; необязательная разметка тем моделью разово и с кэшем (тратит кредиты, включается пользователем).
- **Подписчики после поста.** Сдвиг `channel_followers` за сутки после поста: слабый сигнал, всегда с пометкой, что это корреляция.
- **Карта покрытия.** Явно показываем, с каких каналов мы получаем метрики, а с каких нет.

## Слой 2. Движок инсайтов

Для каждого признака сравниваем группы с поправкой на малые выборки (усадка к общему среднему, доверительный интервал бутстрапом). Это защищает от главной ошибки аналитики на малых данных: перебрать много признаков и найти «закономерность» из случайного шума. Поэтому показываем не больше 3 сильнейших инсайтов за раз и считаем, сколько признаков проверено.

Типы инсайтов:

| Тип | Пример | Действие одной кнопкой |
|---|---|---|
| timing | «Вторник и четверг 09–12 дают +30%» | поставить слоты в следующую серию |
| format | «Короткие посты с вопросом в начале лучше» | подсказка в генерацию текста |
| topic | «Про инструменты читают, про новости почти нет» | предложить 3 темы на неделю |
| cadence | «После 3 постов в день реакции на пост падают» | ограничить частоту в плане |
| repackage | «Сильный пост вышел только в Bluesky» | черновики для других сетей |
| evergreen | «Этот пост 60 дней назад всё ещё получает просмотры» | черновик повторной публикации с новым заходом |
| gap | «В Mastodon вы не писали 12 дней, там охват выше» | добавить пост в план |
| fatigue | «Тема X повторялась 4 раза, каждый раз слабее» | отдохнуть от темы |

## Слой 3. Действия (то, что отличает нас от обычной аналитики)

Все действия создают **черновики на согласование**, а не публикуют сами (одно правило и для Pro, и для Cowork).

- **Переупаковка.** Для сильного поста из одной сети создаём адаптации под остальные подключённые каналы (длина, хэштеги, ссылка) как черновики.
- **План следующей недели.** Лучшие слоты (`planSeriesTimes`) + темы, которые работали + пробелы по сетям. Показывается как `dry_run` серии, подтверждается одним кликом или фразой в Claude.
- **Эксперименты.** Гипотеза «с картинкой лучше» превращается в тест: Vane ставит 6–8 постов с чередованием варианта, потом сообщает результат («подтвердилось, +24%, уверенность средняя»). Так инсайты становятся доказанными, и пользователь видит, что мы не гадаем.
- **Карточка стиля.** Компактный блок (до ~600 символов) «что работает у этого автора»: подставляется в генерацию текста в Vane и в `vane_get_voice`, чтобы Claude писал не только в голосе автора, но и по его же рабочим паттернам.

## Поверхности

- **Дашборд, вкладка Insights:** карточки инсайтов с доказательствами и кнопкой действия; прогресс «данных ещё не хватает».
- **Еженедельный дайджест** (e-mail и Telegram-бот, они уже есть в аналитике): 3 инсайта + предложенный план недели.
- **MCP / Claude:** новые инструменты `vane_get_insights` и `vane_plan_week` (и расширение `vane_analyze_performance`). Сценарий для витрины каталога: «Что мне постить на следующей неделе?» → ответ с цифрами и планом → «запланируй» → серия поставлена. Это самый наглядный демо-сценарий коннектора.
- **Cowork:** отдельный набор для команды, см. раздел «Для команды» ниже.

## Разделение по аудитории

Принцип: что решает вопрос «как мне писать лучше» — это Pro. Что решает вопрос «как нашей команде и клиентам работать вместе и показывать результат» — это Cowork. Соло-основателю не нужны клиентские отчёты, роли и разбор согласования; маркетологу не хватает ради них одного автора.

### Pro: для одного автора (вкладка Analytics → Insights)

| Функция | Что даёт |
|---|---|
| Исправленная математика | сравнение по одной стадии, часовой пояс, медиана вместо среднего (в базовом анализе у всех планов) |
| Карточки инсайтов | timing, format, topic, cadence, fatigue с доказательствами и уровнем уверенности |
| Переупаковка | сильный пост из одной сети → черновики для остальных своих каналов |
| Вечнозелёные | предложить повторить старый сильный пост с новым заходом |
| План недели | слоты + темы, что работали + пробелы по сетям; подтверждается одним кликом или в Claude |
| Эксперименты | простой A/B на своём аккаунте («с картинкой / без», «утро / вечер») |
| Карточка стиля | паттерны автора в генерации текста и в `vane_get_voice` |
| Еженедельный дайджест | 3 инсайта и план на неделю в e-mail или Telegram |
| MCP | `vane_get_insights`, `vane_plan_week`, расширенный `vane_analyze_performance` |

Всем планам (в том числе бесплатному) остаются топ и слабые посты и лучшее время с пометкой «мало данных», но уже на исправленной математике.

### Cowork: для команды маркетологов и агентств

Всё из Pro работает на уровне рабочего пространства (данные берутся по постам, созданным через согласование), плюс то, что без команды не имеет смысла:

| Функция | Что даёт | Откуда данные |
|---|---|---|
| Отчёт для клиента | страница по ссылке без входа (как ссылка согласования): период, охват, лучшие посты, что делали, что дальше; недельный и месячный, с названием и логотипом команды | `post_metrics` по постам воркспейса |
| Кампании | посты группируются в кампанию (метка), отчёт и итог по кампании: «запуск X дал…» | новая метка на элементе |
| Аналитика согласования | где застревает контент: время в «на согласовании», доля возвратов, сколько правок до одобрения, скорость ответа клиента, узкое место (автор, шаг, клиент) | `workspace_log`, `workspace_items`, `workspace_comments` |
| Вклад авторов | чьи посты чаще попадают в сильные, кто сколько отправил на согласование, сколько вернули (виден только владельцу; без рейтингов «лучший/худший» по умолчанию) | `workspace_items.author_id` + метрики |
| Цели и план/факт | цель на месяц (посты, охват, реакции) и темп выполнения; «ритм публикаций по каналам против плана» | новая таблица целей |
| Нагрузка команды | сколько черновиков у кого, что висит дольше N дней, дыры в календаре на 2 недели вперёд | `workspace_items`, расписание |
| Инсайт → задача | кнопка действия создаёт не личный черновик, а элемент воркспейса на конкретного человека; дальше он идёт обычным согласованием | `workspace_items` |
| Командный плейбук | подтверждённые инсайты и эксперименты сохраняются в общую библиотеку («что у нас работает»), её видят все участники | общая библиотека (сниппеты) |
| Дайджесты по ролям | владелец: итоги и узкие места; редактор: его очередь и что вернули; клиент: недельная сводка по ссылке | существующая рассылка Cowork |
| Эксперименты на команду | тест с согласованием: варианты проходят одобрение, результат попадает в отчёт клиенту | эксперименты |

Права обязательны с первой версии: участник с ограничением по каналам видит инсайты и отчёты только по своим каналам; клиентская ссылка показывает только то, что владелец включил в отчёт; закрытое (`draft`) и внутренние комментарии наружу не попадают. Замороженный воркспейс (план владельца истёк) отчёты клиентам не отдаёт.

### Зависимости и честные оговорки

- Метрики приходят только по Bluesky, Mastodon и DEV: Telegram через Bot API не отдаёт просмотры и реакции, других сетей в Vane пока нет. В отчёте клиенту по таким каналам пишем «показатели сети недоступны», не рисуем нули. Заготовка под новые сети: см. «Решения» ниже.
- Несколько клиентов у одного владельца решено «клиентами внутри пространства»: см. «Решения» ниже.
- Связь «пост → элемент воркспейса» идёт через `group_id`; для старых постов без элемента авторство неизвестно и в «вкладе авторов» не учитывается.

## Решения (10.12.2026)

### Метрики: готовим место под новые сети

Таблица `post_metrics` уже общая (просмотры, лайки, ответы, репосты, все могут быть пустыми), поэтому схему менять не нужно. Сейчас в `lib/metrics.ts` сети жёстко прописаны в списке и в одном выражении выбора. Делаем реестр: «сеть → функция, которая по `external_id` поста возвращает метрики (и, отдельно, число подписчиков)». Список `METRIC_PLATFORMS` и выборка сборщика строятся из реестра. Подключение новой сети = одна функция в реестре, дальше крон собирает замеры сам (1 ч, 1 день, 7 дней, 30 дней), а инсайты и отчёты подхватывают данные без правок.

При добавлении сетей с проверкой приложения (например, Meta): права на чтение статистики запрашивать сразу вместе с правами публикации, чтобы не проходить проверку второй раз. Точные названия прав сверить в документации сети на момент подачи.

### Несколько клиентов: «клиенты внутри пространства», не несколько пространств

Что в схеме сейчас: `workspaces.owner_id` уникален, а у участника есть уникальный индекс по `user_id` (человек состоит в одном пространстве). Каналы, библиотека и посты принадлежат аккаунту владельца. Несколько пространств на одного владельца потребовали бы снять оба ограничения, переписать определение «текущего пространства» во всех запросах, добавить переключатель и придумать, как делить каналы, лимиты постов и места между пространствами.

Клиент внутри пространства проще и ближе к тому, как работает агентство: клиент = именованная группа каналов владельца + своя ссылка согласования + свой отчёт. Участник с ограничением по каналам уже умеет видеть только свои каналы, поэтому «менеджер клиента А» = участник с каналами клиента А. План остаётся один, лимиты общие (5 мест, 3000 постов, 500 МБ), число клиентов ограничиваем параметром плана.

Что нужно сделать: таблица `workspace_clients` (имя, цвет/логотип, список каналов), привязка элемента и кампании к клиенту, фильтр по клиенту везде (согласование, календарь, отчёты, инсайты), отчёт и ссылка согласования на клиента.

Условие до начала: закрыть пункт 9 из ревизии безопасности. Сейчас участник с ограничением по каналам всё равно видит все элементы и всю библиотеку владельца; с клиентами это стало бы утечкой между клиентами. Изоляция по клиенту должна быть жёсткой (на сервере, в каждом запросе), а не только в интерфейсе.

Если позже понадобятся совсем раздельные команды на каждого клиента, это можно продавать отдельно (дополнительное пространство), но на первом этапе не делаем.

## Права доступа: два набора, которые складываются

Два независимых права, проверяются раздельно:

- **Аналитика Pro** (продукт «Analytics Pro», `isAnalyticsPro`; сейчас её включают также Suite и Agency). Открывает набор «Pro» выше. Cowork её **не** включает: её нужно купить отдельно.
- **Cowork** (план Cowork владельца активен, пространство не заморожено). Открывает набор «Cowork» выше.

| У аккаунта есть | Что открыто |
|---|---|
| ничего (Free, или платный план без аналитики) | базовое: топ/слабые посты, лучшее время с пометкой честности |
| Аналитика Pro | набор Pro (карточки инсайтов, план недели, эксперименты на себе, дайджест, MCP) |
| Cowork | набор Cowork, не требующий движка инсайтов: аналитика согласования, вклад авторов, нагрузка и календарь, клиенты, отчёты клиентам по метрикам, цели, кампании |
| Cowork + Аналитика Pro | оба набора, и поверх них то, что работает только вместе: инсайты на уровне пространства (по всем постам команды), «инсайт → задача» для сотрудника, эксперименты с согласованием, командный плейбук, отчёт клиенту с блоком «что сработало» |

Правила:
- В пространстве право на аналитику Pro берётся у **владельца**: участникам отдельно покупать не нужно, а без Analytics Pro у владельца они видят только набор Cowork.
- Если Cowork заморожен (план владельца истёк), командный набор закрыт, личный набор Pro по-прежнему работает, пока действует Analytics Pro.
- Новые MCP-инструменты инсайтов проверяют Analytics Pro; существующие `vane_analyze_performance`, `vane_best_times`, `vane_get_voice`, `vane_create_series` остаются на платных планах, как сейчас.

## Тарифы и кредиты

См. таблицу прав выше.

ИИ-кредиты тратятся только на необязательное: разметку тем и генерацию текста черновиков. Вся математика и сами инсайты бесплатны по кредитам.

## Фазы

1. **Фундамент (общее ядро, чистая логика + тесты). СДЕЛАНО 10.12.2026:** `lib/perfcore.ts` (медиана, базовая линия сети, уверенность, часовой пояс), реестр сетей `METRIC_SOURCES` в `lib/metrics.ts` (один список для крона и дашборда), `analyze` и «Лучшее время»/«Форматы» сравнивают посты по замеру «сутки» (`COMPARE_STAGE`); тест `scripts/perfcore-unit.mjs`. Реестр сетей для сбора метрик (место под новые сети), сравнение по стадии, часовой пояс, базовая линия по медиане, признаки, модель уверенности. Старый `analyze` работает поверх нового ядра, формат ответа MCP не ломается.
2. **Pro: инсайты. СДЕЛАНО 10.12.2026 (без нового MCP-инструмента):** `lib/insights.ts` (сравнение «с признаком / остальные» по времени, дню, медиа, длине, ссылке, хэштегам, вопросу, заходу и темам-хэштегам; пересэмплирование с поправкой на число сравнений, максимум 3 находки, по одной на признак, детерминированно, без ИИ), вкладка Insights в аналитике (только Analytics Pro), блок «Findings» в ответе `vane_analyze_performance` для Analytics Pro (остальным одна строка про Analytics Pro). Отдельный инструмент `vane_get_insights` не добавлен намеренно, чтобы не менять список из 16 инструментов, пока коннектор на ревью в каталоге; добавить после одобрения. Тест `scripts/insights-unit.mjs`.
3. **Pro: действия. СДЕЛАНО 10.12.2026:** `lib/suggestions.ts` и `/api/analytics/suggestions` (только Analytics Pro): переупаковка сильного поста в сети, где его не было (текст подгоняется под самый короткий лимит), возврат вечнозелёного поста (45–180 дней, не повторялся), план следующей недели (свободные слоты, подтверждённые находки, «тихие» сети), карточка стиля до 600 символов. Действие только сохраняет ЧЕРНОВИК (из 5 мест; ничего не удаляется ради места, повтор не создаёт копию; текст берётся на сервере, а не из браузера), ничего не публикует и не ставит в расписание, ИИ-кредиты не тратятся. В Claude: блок «Ideas» в `vane_analyze_performance`, карточка стиля в `vane_get_voice` (для Analytics Pro). Отдельные инструменты (`vane_plan_week`) отложены до одобрения коннектора. Не сделано: подстановка карточки стиля в генерацию текста внутри дашборда (добавит задержку на каждый вызов ИИ; нужен кэш), копирование картинки в черновик. Тест `scripts/suggestions-unit.mjs`.
4. **Cowork: аналитика процесса. СДЕЛАНО 10.12.2026:** `lib/approvalstats.ts` и `GET /api/cowork/process?days=7|30|90` (только владелец, нужен план Cowork): типичное (медиана) время по шагам (черновик → отправка, ревью, ответ клиента, одобрение → расписание), доля возвратов, правок до одобрения, узкое место (называется, только если шаг заметно медленнее следующего: ≥1 ч и ≥1,5×), посты на ревью сейчас, таблица авторов (по алфавиту, не рейтинг), загрузка и пустые дни на 14 дней вперёд в часовом поясе владельца. Меньше 3 случаев: вместо числа «мало данных». Данные только из `workspace_log`, миграций нет. Блок «How approval is going» на странице команды. Тесты `scripts/cowork-process-unit.mjs`, `cowork-isolation-unit.mjs`. Вместе с ним закрыт пункт 9 ревизии (изоляция по каналам), места при принятии приглашения, зависшие «scheduled», перебор e-mail в приглашениях.
5. **Cowork: клиенты и отчёты клиентам. СДЕЛАНО 10.12.2026:** таблицы `workspace_clients` (имя, логотип из Library владельца, группа каналов владельца; до 20) и `client_report_links` (миграция `0030-workspace-clients.sql`, один раз `npm run db:migrate:workspace-clients`). Пост принадлежит клиенту, если у него есть каналы и все они клиентские (без нового столбца в постах); фильтр по клиенту в списке постов (`GET /api/cowork/items?client=`) и в интерфейсе. Страница `/client-report#токен` (публичная, без аккаунта, токен в #-части, в базе только SHA-256, 404 на неверный/просроченный/отозванный, троттлинг, пауза 402 при остановленном Cowork): опубликовано за 7/30/90 дней по сетям, просмотры и реакции там, где сеть их отдаёт, лучшие посты, «Coming up» (одобренные посты клиента на 14 дней) и блок «What worked» только если у владельца есть Analytics Pro (те же честные находки, что во вкладке Insights, по каналам клиента). Клиент не видит: e-mail, комментарии команды, id и данные каналов, другого клиента. Управление (владелец): `/api/cowork/clients`, блок «Clients» на странице команды. Тест `scripts/cowork-clients-unit.mjs` (23). Не сделано: клиентский фильтр в календаре отдельной кнопкой, инсайты внутри кабинета по клиенту, ссылка согласования «по клиенту».
6. **Cowork: кампании, цели, инсайт → задача, плейбук. СДЕЛАНО 11.12.2026:** кампании и цели в разделе Plan воркспейса (`workspace_campaigns`, `workspace_goals`, миграция `0032`, прогресс цели вводится вручную), задачи (`workspace_tasks`), раздел «What works» (`/api/cowork/insights`): находки из `findInsights` по цифрам владельца (нужен Analytics Pro владельца), суженные до каналов участника; кнопка «Make a task» создаёт задачу, «Keep in playbook» сохраняет находку в общий плейбук (`workspace_playbook`, миграция `0034`). Задача и строка плейбука строятся на сервере из пересчитанной находки, не из текста браузера; ничего не публикуется. Аналитика участникам: `?workspace=1` в `/api/analytics/{overview,insights,post}`, владелец видит всё, редактор свои каналы, зритель только если владелец включил (`workspace_settings`, миграция `0033`), только чтение, Pro по плану владельца. Тесты `cowork-plan-unit`, `cowork-analytics-unit`, `cowork-insights-unit`.
7. **Pro и Cowork: эксперименты, дайджесты. СДЕЛАНО для Cowork 11.12.2026:** эксперименты воркспейса (`workspace_experiments`, `workspace_experiment_items`, миграция `0035`): два варианта одной идеи как обычные посты воркспейса, которые идут через согласование; через сутки после выхода сравниваются типичные (медиана) реакции стадии «сутки»; вердикт честный: меньше 3 измеренных постов на сторону — «ждём», разница меньше 25% — «нет явной разницы», иначе «склоняется к…, это не доказательство». Дайджест по ролям: в понедельник каждый участник получает свой короткий список (возвращённые посты и открытые задачи), только если что-то ждёт именно его; владелец по-прежнему получает отчёт команды. Тесты `cowork-experiments-unit`, `cowork-notify-unit`. Не сделано: эксперименты Pro для одного автора (вне воркспейса) и клиентский дайджест.
8. **Бенчмарки (НЕ сделано, ждёт решения: политика конфиденциальности и достаточно пользователей).** Анонимное «посты вашего типа» по всем пользователям; нужно обновить политику конфиденциальности и иметь достаточно пользователей.

Миграции почти не нужны в фазах 1–2 и 4; дальше появятся `insights_seen`, `experiments`, `workspace_campaigns`/метка кампании, `workspace_goals`, `report_links`.

## Риски и как с ними жить

- **Мало данных** (3 сети с метриками, у новых пользователей постов мало): правило честности + прогресс до порога + карта покрытия. Не изображаем уверенность, которой нет. Это и есть позиционирование: «аналитика, которая говорит, когда не знает».
- **Ложные закономерности:** усадка, лимит 3 инсайта, обязательные доказательства, эксперименты для проверки.
- **Нагрузка:** расчёт по запросу на пользователя (до 300 постов) и кэш готовых инсайтов, пересчёт по крону после новых замеров.
- **Расширение метрик на другие сети** упирается в их API; это отдельная работа, ядро от неё не зависит.

## Как поймём, что работает

Доля Pro-пользователей, открывших Insights за неделю; доля инсайтов, по которым нажали действие; доля предложенных планов недели, которые подтвердили; конверсия Free → Pro из карточки «что дальше».

## Update 2026-12-11
- Brand rules (Library → Brand rules): tone, banned words and required hashtags per workspace. Owner edits; the post editor warns only and never blocks. Table `workspace_brand` (migration 0036, `npm run db:migrate:workspace-brand`).
- Author-deletion handover: when a member deletes their account, their posts and approval links pass to the workspace owner (`handOverWorkspaceWork`).
- Interface polish: grouped sidebar, section icon tiles, button/focus/input/card refinements.

## Live work (2026-12-11)
Everyone in the workspace sees who is online, where their pointer is on the Ideas board and the mind map (with name), which node or sticky they are dragging (it moves live for the others), which post they have open or are typing in (badge on the card, bar in the post drawer), and the board reloads itself when a teammate changes something (never while you are typing or dragging). Table `workspace_presence` (migration 0037, `npm run db:migrate:workspace-presence`), endpoint `/api/cowork/presence`, client `workspace-presence.js`. It is polling (about 0.7 s with company, 4 s alone), not sockets: positions glide between updates; true multi-cursor text editing would need Durable Objects.

## Workspace audit, 2026-12-11

21 findings fixed: comment rate limits and thread cap, one owner notification per post per 10 min; cheap presence (one conditional upsert, separate shield bucket); optimistic conflict checks (`was` / `ifUpdated`, 409 `changed`); latest-300 comments; delete only your own (owner any); strict CSP on workspace, approve, client-report, analytics; experiments and playbook hidden without Analytics access; safe channel-limit parsing; board-bounded idea coordinates; atomic limits and one draft per idea; digest uses the owner's timezone; owner account deletion with members needs confirmation and warns the team. Tests: `scripts/cowork-audit-unit.mjs`.

## Chat audit, 2026-12-11

Chat is HTTP polling (no WebSockets), cookie + exact-origin CSRF check. Fixed: atomic message insert (status, intro-once, follow, blocks checked in the same statement), atomic rate limits (`take`/`giveBack`), a pending request is hidden and cannot be accepted once the requester unfollows, three declines end requests for good, conditional restart after a decline, bidi overrides / zero-width / Zalgo refused, `Cache-Control: private, no-store` on all API answers, strict CSP on /messages, `?with=` lookup by pair. Tests: `scripts/chat-unit.mjs` (Audit section).

Chat follow-up, 2026-12-11: messages are numbered inside their chat (`chat_messages.seq`, migration 0038, `npm run db:migrate:chat-seq`); the API shows only that number. New PUT `/api/messages/:id {action:'close'}` and PUT `/api/follows {handle, removeFollower:true}` (closes the chat with that follower at once).

## Workspace: roles, AI, Notion (2026-12-11)

- Roles: owner · manager (editor + approve/return, never schedules) · editor · analyst (viewer + Analytics) · viewer. Stored as the old `role` plus `team_role` (migration 0040, `npm run db:migrate:workspace-roles`); each member has `display_name` (own), `title` and `duties` (owner).
- AI: `/api/cowork/ai` forwards to `/api/ai` for people who may edit, tools clean, hashtags, tone, hook, cta, reformat, generate, review, translate, repurpose, plan; spends the person's own credits; the team's brand rules are added to generate/hook/cta/plan.
- Notion: owner-only connection of one database (`/api/cowork/notion`, migration 0039, `npm run db:migrate:workspace-notion`); secret stored encrypted; editors import pages as drafts and send posts. Tests: `scripts/cowork-extras-unit.mjs`.

### Managers are told too
A post sent to review now reaches the owner and every manager (not the sender); a client's approval or return reaches the owner, the author and the managers. Approved, returned and scheduled still go to the author only.

### Search and mobile fixes
Ctrl/Cmd+K, "/" or the Search button in the sidebar opens a search over posts, ideas, tasks and the library (client side, from what each person is already allowed to read). On phones the top bar no longer stretches to fill short pages, and the Notion steps wrap correctly.

### Second audit (roles, Notion, notices) and the mind map
- A manager cannot approve their own post. The e-mail about a post only goes to people who may see its channels. The Notion page lists links only for posts the person may see. An unfinished send to Notion is let go after two minutes. Import looks through up to 200 pages (older ones arrive on later presses). The owner can disconnect Notion even while the plan is paused.
- Names: no copies of somebody else's name or of "Owner", invisible characters are cut out; duties keep their lines.
- Mind map: the busiest node is the heart (bigger, glowing), nodes nearer to it are larger, lines carry the colours of both ends and are heavier near the heart.

### Pro Lab (closed)
The solo part of the workspace, as an add-on to Pro. Nothing public mentions it.
- **Access:** table `lab_pass` (like `ai_pass`). Switch on in /admin → user → Pro Lab (days or no end), or by a paid order. A Lab account may open `workspace.vaneapp.dev` even while the Cowork module is closed. `lib/labpass.ts`, `lib/coworkaccess.ts` (`canOwn`, `isSolo`, `teamOnly`).
- **What it is:** a workspace of one person: Posts (draft → scheduled directly: the server walks submit and approve itself so the history stays whole), Ideas, Mind map, Plan, Tasks, Library, Notion, AI in the editor, search, What works, Experiments. No Team, no invitations, no Clients, no client links (409 `team_only`). Cowork plus Lab is a normal team workspace.
- **Ending:** when the pass ends the workspace is paused (read-only), everything is kept.
- **Buying (both rows are OFF until you switch them on in /admin → Plans, and the prices are placeholders to set there):** `lab` (add-on, $6.99, needs an active Pro) and `pro-lab` (Pro and Lab in one payment, $19.99; stores plan `pro` plus the Lab pass). Run `npm run db:migrate:lab` once.

### Creator (closed)
Media Kit, Deals and the Weekly Coach for people who earn from their audience. Nothing public mentions it; the page is `vaneapp.dev/creator` (noindex, no inline script) and looks like the Cowork workspace with a warmer accent (`creator.css` on top of `workspace.css`).
- **Access:** table `creator_pass` (like `lab_pass`). Switch on in /admin → user → Creator (days or no end), or by a paid order. The module `creator` is a closed preview, so every `/api/creator/*` route answers 403 `no_creator` without an active pass; a pass holder passes the module gate. Migration `0042-creator.sql` (`npm run db:migrate:creator`).
- **Buying (both rows OFF until you switch them on in /admin → Plans, prices are placeholders):** `creator` (add-on, $7.99, needs an active Pro) and `pro-creator` (Pro and Creator in one payment, $20.99).
- **Media Kit:** `creator_kits`, one per person. The public page `/kit/<address>` is rendered on the server with escaped text and a CSP that allows no script; it exists only while it is published AND the pass is active, and shows only the numbers the person switched on (followers, views, engagement, posts, chosen best posts). Numbers are live from the person's own results (90 days). Addresses are unique, 3 to 30 characters, a few words are reserved.
- **Deals:** `creator_deals`: seven stages, value (money of different currencies is never added together), due date, deliverables (each can point to a post), notes and contact that only the owner sees. The status page for a brand `/deal/<token>` (48 hex characters, off until shared, a new link kills the old one) shows the stage, the deliverables and the results of linked posts that are done: never the value, notes or contact.
- **Weekly Coach:** last 7 days against the 7 before, best hours, what worked, quiet channels, deliverables due. "Plan my week" calls the existing AI tool `plan` (so it costs one AI credit of the person's own account and passes the AI's errors on) and keeps the plan of the week in `creator_weeks` (the last 8 weeks). Each idea can be copied, saved as a draft or scheduled through the normal post API.
- **Tests:** `scripts/creator-unit.mjs`.

### Creator: review fixes
- Pro + Creator / Pro + Lab never replace a Cowork or Suite plan (checkout refuses it, `activate` keeps the plan); the Creator add-on goes on Pro, Cowork and Suite.
- Engagement counts only posts that report views. Highlights are checked against the person's own sent posts, not a top-12. The public kit is cached for a minute (a save clears it) and loads only the numbers switched on.
- Weekly Coach never pushes out an old draft (it says when the 5 drafts are full) and passes the AI's Retry-After on. Brand link works at once (sharing saves immediately). `/creator` lives on vaneapp.dev only.
- Admin: Revoke ends a Lab/Creator pass that came with the plan (hand-given ones stay); "Take it offline" for a public media kit.

### Entry points and install
- The dashboard shows big cards next to Studio and Analytics: **Workspace** (or Pro Lab) for accounts that have a workspace or may create one, **Creator** for accounts with a pass. Others see nothing.
- Admin → user card → **Install Lab and Creator** creates the Lab and Creator tables and the four plan rows (the same as the two `db:migrate` commands; safe to press twice). `lib/addonsetup.ts` is kept equal to the migration files by `scripts/creator-unit.mjs`.

### Cowork: live objects
- While somebody drags or moves a pointer in the view you are in, the beat is 450 ms (otherwise as before) and objects glide (0.45 s linear) instead of jumping. Quick beats skip the content fingerprint (`?lite=1`; it is read on every third one), so the cost stays small; the shield's presence limit is unchanged.
- Dragging a post card or a task now shows it to the others as "held" with the name. A board is not reloaded under a drag in progress.

### Creator: notices, empty states, add-on rule
- `migrations/0043-creator-notice.sql` (`npm run db:migrate:creator-notice`, also part of the admin "Install Lab and Creator"): table `creator_notice`. When a brand opens the media kit or a deal report, the owner gets one Telegram message a day per page, only if they linked the Analytics bot (linking is the opt-in; no e-mail is ever sent for this). Best effort: a missing table or Telegram being down never affects the page.
- Creator Home: a card to connect a channel when none is connected, a note when no post has gone out yet, and a card explaining the Telegram notice.
- Add-on rule (decided): an add-on bought on its own (Lab, Creator) works for the period that was paid, whatever happens to Pro; the Pro + Lab and Pro + Creator bundles end together. Nothing is switched off early.
- Live check (Playwright, two users): with a peer dragging a map node, the other screen polls every 450 ms, the node glides and carries "held by <name>".

### Guest mode (branch guest-mode, finished)
- "Continue as a guest" on the login page (`POST /api/auth/guest`) makes a throwaway account (`guest-<id>@guest.vaneapp.dev`, no password) on the Guest plan: 5 posts, 2 channels, posting only. Numbers in /admin → Plans (row "guest"), days and locked modules in /admin → Guests. Migration `0044-guest.sql` (`npm run db:migrate:guest`; also in `schema.sql`).
- The dashboard shows a banner with the days left and a **Create account** button. `/login?mode=register` does not bounce a guest away: the same row becomes the real account (address, password, name), so the channels and posts stay; the Guest plan is taken off (with the e-mailed code the claim is carried in the parked sign-up and checked again at verification). Only a row with no password and a synthesised address can be claimed.
- `/api/auth/me` returns `guest` (days left, lapsed, locked); `/api/modules` adds the locked modules to `off` and `guest`, so the tabs show "Soon" and the dialog says the module needs a full account. The API answers 403 `guest_locked`.
- A guest cannot buy (checkout 403, no real address) and gets no e-mail (mail to the guest domain is skipped).
- When the days end the account serves the Free Trial limits; the cron deletes guest accounts two weeks after (hourly, up to 20 a run; never a real account, never one with no end date, never a paid one). The Users list in the admin marks guests with a "Guest" tag.

## Link clicks (2026-12-11)
"Count clicks on links" in the composer (API field `track_links: true`) swaps each link in the post for `https://vaneapp.dev/l/<code>`: one code per link per channel, so the counts can be told apart by network. The redirect is `functions/l/[code].ts` (302, `no-store`); only a GET from something that looks like a person is counted (link-preview bots, crawlers, an empty user agent and HEAD are redirected but not counted). Nothing about the visitor is stored, only the counter and the time of the last click. `utm: true` still works with it: the visitor lands on the link with `utm_source=<network>`.
Where it shows: Creator → Media kit lists the links with total and per-network clicks (`GET /api/links?days=90`), and a switch "Link clicks" puts the five most clicked links (host and path only, no query) on the public kit. Table `link_clicks`, migration `0045-link-clicks.sql` (`npm run db:migrate:link-clicks`); a post with the option on fails to save until the table exists, other posts are not affected. Posts edited afterwards keep the short links already in them; links typed in later are not counted. Test: `scripts/linkclicks-unit.mjs`.

## Your own Telegram bot for assistant reports (2026-12-11)
Agents tab → "Messages from your assistant": paste the token of a bot made in @BotFather (press Start in it first), and the paid-plan MCP tool `vane_notify_me` appears for that account (it is listed only while a bot is connected, so the connector's normal tool list is unchanged). It writes plain text, up to 3,800 characters, to the private chat of the person who pressed Start, at most 60 a day; it cannot write to anyone else. Why it exists: scheduled Claude runs have no network access to Telegram, but they do reach Vane through MCP. The token is encrypted (`ENCRYPTION_KEY`) and never returned. `GET/PUT/POST/DELETE /api/notifier`, `lib/notifier.ts`, table `notifier_bots` (`migrations/0046-notifier.sql`, `npm run db:migrate:notifier`). Test: `scripts/notifier-unit.mjs`.

## Run now from your own bot (2026-12-11)
Connecting the bot also sets its webhook (`/api/notifier/hook/<secret>`, random per account). Messages from the connected chat only: `/run [focus]` queues a request (max 3 waiting, 10 a day), `/status`, `/help`. The assistant calls the MCP tool `vane_next_request` at the start of each scheduled run; a request means a full run now with that focus. Needs migration 0047 (`npm run db:migrate:agent-requests`), then disconnect and connect the bot once so the webhook is set.

## Replies to you (2026-12-11)
`/watch bsky you.bsky.social`, `/watch mastodon @you@instance`, `/watch hn you`, `/watch devto you`, `/watch gh you` in your own bot (up to 8). The cron (every 10 minutes, lib/replywatch.ts) reads only public endpoints, and sends one message per new reply to your posts or comments from the last 14 days, with an "Open and reply" button. The first check of a new watch only remembers what is already there. Needs migration 0049 (`npm run db:migrate:reply-watch`) and a cron deploy (`npm run cron:deploy`).

## Inbox (2026-12-11, closed preview `inbox`)
inbox.vaneapp.dev (its own product, next to Studio, Creator and Analytics; public/inbox.html): replies, mentions and quotes from connected Bluesky channels (listNotifications with the channel's app password; the session is cached encrypted in `inbox_sync`) and replies to your recent Mastodon statuses (public context on your instance), plus replies found for `/watch` accounts (read-only). Answer from Vane: Bluesky posts a reply with root/parent, Mastodon posts a status with `in_reply_to_id` and the author's @mention. Open / Done / All, network filter, keys j/k/e/r, Ctrl+Enter. The cron syncs people who opened Inbox every 10 minutes; after a channel's first sync, new items also go to the person's own Telegram bot. API: `GET/POST/PATCH /api/inbox`. Needs migration 0050 (`npm run db:migrate:inbox`), a cron deploy, and the module opened in /admin → Modules (or the account on the exceptions list).


## Own hosts for Creator and Inbox (2026-12-11)
creator.vaneapp.dev serves Creator at /, inbox.vaneapp.dev serves Inbox at /, chat.vaneapp.dev serves the chat (/messages) at /; /creator, /inbox and /messages on any other Vane host forward there; the public /kit and /deal pages stay on vaneapp.dev. Add all three as custom domains of the Pages project (Cloudflare → Pages → vaneapp → Custom domains); the sign-in cookie already covers every *.vaneapp.dev host.
