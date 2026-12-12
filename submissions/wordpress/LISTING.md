# WordPress.org: каталог плагинов

Подача: https://wordpress.org/plugins/developers/add/ (нужен аккаунт wordpress.org, двухфакторная защита обязательна). Загружается один zip, проверка вручную командой плагинов, ответ обычно за 1 до нескольких недель. После одобрения вы получаете SVN-репозиторий.

## Что в папке
- `vane-social-scheduler.zip`: плагин v2.1.0 (внутри папка `vane-social-scheduler/`), идентичен `public/downloads/vane-for-wordpress.zip`. Его и загружать в форму.
- `assets/`: **для SVN-папки `/assets/`, не для zip**: `icon-128x128.png`, `icon-256x256.png`, `banner-772x250.png`, `banner-1544x500.png` (готовые, тёмный фирменный стиль).
- Скриншотов нет (`screenshot-1.png`…): их нужно снять с живого сайта, см. ниже.

## Соответствие 18 правилам (Detailed Plugin Guidelines)
| Правило | Состояние |
|---|---|
| 1. Совместимая с GPL лицензия | ✅ GPLv2 or later в заголовке и readme |
| 2. Ответственность разработчика | ✅ |
| 4. Читаемый код, без обфускации | ✅ (`admin.js`, `sidebar.js` не минифицированы) |
| 5. Нет trialware | ✅ нет заблокированного кода |
| 6. SaaS разрешён, если сервис даёт реальную функциональность и описан в readme | ✅ раздел **External services** в `readme.txt`; ключ API хранится на сервере WordPress и в браузер не отдаётся |
| 7. Нет сбора данных без согласия | ✅ нет телеметрии и трекинга; обращения к Vane только по действиям админа и по автопубликации, которую он включил |
| 8. Нет исполняемого кода с чужих серверов | ✅ JS/CSS локальные |
| 10. Нет внешних ссылок «Powered by» без согласия | ✅ |
| 12. Нет спама в админке, нет рекламы-баннеров | ✅ |
| 17. Соблюдение торговых марок | ✅ слаг `vane-social-scheduler` не начинается с чужого бренда |
| 18. Право менять правила | — |

## Что сделать до подачи
1. **Аккаунт wordpress.org** (логин нужен в `Contributors:`). Сейчас в `readme.txt` стоит `Contributors: vane`. Это должен быть **реальный логин на wordpress.org**, иначе ревьюер запросит исправление. Скажите мне логин, я поправлю и пересоберу zip. Тот же логин нужен как автор в заголовке плагина (Author URI можно оставить vaneapp.dev).
2. **Tested up to.** WordPress 7.2 вышел 8 декабря 2026; в `readme.txt` указано `7.1`. Установить плагин на WordPress 7.2 (например, через playground.wordpress.net или на тестовом сайте), пройти сценарий ниже и, если всё работает, поменять на `Tested up to: 7.2`. Я не менял это без проверки.
3. **Plugin Check.** Поставить на тестовый сайт плагин «Plugin Check» (Plugin Check (PCP), официальный) и прогнать `vane-social-scheduler`. Ошибок (error) быть не должно, предупреждения допустимы. Именно этот инструмент использует и команда ревью.
4. **Сценарий проверки (10 минут):** активировать → Vane → вставить тестовый ключ `cpost_test_…` → список каналов загрузился → «Post» → видно «test post accepted» → опубликовать запись → в редакторе боковая панель Vane → Настройки → автопубликация включается и выключается → деактивировать и удалить плагин (проверить `uninstall.php`: опции и cron убраны).
5. **Скриншоты** (1280×720 и больше, PNG): 
   1. Дашборд: форма поста с каналами и счётчиками символов. 
   2. Очередь запланированных постов. 
   3. История с ссылками и причинами ошибок. 
   4. Боковая панель в редакторе записи. 
   5. Настройки: ключ, каналы по умолчанию, автопубликация. 
   Имена `screenshot-1.png`…`screenshot-5.png`, подписи уже можно вставить в `readme.txt` в раздел `== Screenshots ==`:
   ```
   == Screenshots ==

   1. Write a post, pick channels and see each network's character limit.
   2. The queue of scheduled posts, with cancel.
   3. History with links to the live posts and failure reasons.
   4. The Vane panel in the post editor.
   5. Settings: API key, default channels and automatic cross-posting.
   ```
   Раздела `== Screenshots ==` сейчас в readme нет, добавить вместе со снимками.
6. Страница `https://vaneapp.dev/wordpress` должна быть открыта и описывать, где взять ключ (проверено, существует).

## Тексты формы / ответа ревьюеру
**Plugin name:** Vane Social Scheduler  **Slug:** `vane-social-scheduler`
**Short description (readme, ≤150):** Write and schedule social posts from your admin, and cross-post every new article to Telegram, Bluesky, Mastodon and more with Vane.
**Tags (макс. 5):** social media, schedule, cross-post, telegram, bluesky
**Support:** info.vaneapp@gmail.com (после создания ящика); форум плагина на wordpress.org появится после одобрения.

**Если ревьюер спросит про внешний сервис (ответ):**
> Vane Social Scheduler is a client for the Vane service (https://vaneapp.dev), a social media scheduler. The plugin does nothing on its own: the site owner creates a free Vane account, pastes an API key into the plugin settings and the plugin then sends the post text, optional image URL and chosen schedule time to the Vane API (https://vaneapp.dev/api/v1) so that Vane can publish it to the owner's connected social channels. The same happens, only if the owner switches it on, for the title, link and excerpt of a newly published article. Nothing is sent otherwise, there is no tracking or telemetry, and no code is loaded from remote servers. The API key is stored in the options table, is never printed into the admin page or sent to the browser (the dashboard only talks to WordPress REST routes that check `manage_options` / the plugin capability), and is removed on uninstall. Terms: https://vaneapp.dev/terms, Privacy: https://vaneapp.dev/privacy. A test key (prefix `cpost_test_`) can be used to review every feature without posting anything.

**Тестовый доступ для ревьюера:** создать аккаунт Vane `review-wordpress@vaneapp.dev` с ключом `cpost_test_…` и вписать ключ в поле «Notes» формы или в ответ на письмо (в репозиторий не класть).

## После одобрения (SVN)
```
svn co https://plugins.svn.wordpress.org/vane-social-scheduler svn-vane
cd svn-vane
cp -R <распакованный zip>/vane-social-scheduler/* trunk/
cp <submissions/wordpress/assets>/* assets/     # иконки, баннеры, скриншоты
svn add trunk/* assets/*
svn cp trunk tags/2.1.0
svn ci -m "Vane Social Scheduler 2.1.0"
```
`Stable tag` в `readme.txt` должен совпадать с именем папки в `tags/`. Каждая следующая версия: поднять `Version` и `Stable tag`, добавить запись в Changelog, новый tag.
Перед публичным анонсом обновить ссылку на странице `/wordpress` с zip на страницу каталога.
