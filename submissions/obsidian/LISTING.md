# Obsidian: каталог Community (community.obsidian.md)

**Актуально с 12 мая 2026:** подача идёт не через pull request в `obsidian-releases`, а через сайт **community.obsidian.md** (панель разработчика). Проверка автоматическая (политики, качество кода, уязвимости, вредоносный код), ручная только выборочно. Пока в автопроверке есть ошибки, плагин нельзя установить из Obsidian.

## Что в папке
- `vane-obsidian-repo.zip`: **точное содержимое публичного репозитория** (`manifest.json`, `README.md`, `LICENSE`, `styles.css`, `src/`, `esbuild.config.mjs`, `versions.json`, workflow `.github/workflows/release.yml`). Распаковать и залить в репозиторий.

## Что уже соответствует правилам (проверено по документации на 11.12.2026)
| Правило | Состояние |
|---|---|
| В корне репозитория `README.md`, `LICENSE`, `manifest.json` | ✅ |
| `id` уникален и без слова `obsidian` | ✅ `vane` (на 5 декабря в списке из 11 232 записей не встречался; **перепроверить в каталоге перед подачей**: если занят, поменять id) |
| Описание ≤ 250 знаков, начинается с действия, не «This is a plugin», в конце точка, без эмодзи | ✅ |
| Нет `fundingUrl` (донаты не принимаем) | ✅ |
| `minAppVersion` указан (1.4.0) | ✅ |
| `isDesktopOnly: false`, нет Node/Electron API | ✅ (только `requestUrl`, не `fetch`) |
| Названия команд без имени плагина | ✅ |
| Нет примеров кода из шаблона | ✅ |
| Раскрытия в README: сеть, аккаунт, оплата, ключ, файлы, без телеметрии/рекламы/самообновления | ✅ раздел «Disclosures» |
| Нет телеметрии, рекламы, самообновления, обфускации | ✅ |
| Версия `x.y.z`, тег релиза **точно равен** версии (без `v`) | ✅ `1.0.0` |

## Что нужно сделать вам (по шагам)
1. **Создать на GitHub публичный пустой репозиторий** `ULTRAAAA3000/vane-obsidian` (без README и лицензии). Проверено: по этому адресу репозитория сейчас нет. Имя можно другое, но тогда заменить адрес в `esbuild.config.mjs` и `scripts/build-obsidian-plugin.mjs`.
2. Распаковать `vane-obsidian-repo.zip` и залить:
   ```
   git init -b main && git add -A && git commit -m "Vane for Obsidian 1.0.0"
   git remote add origin https://github.com/ULTRAAAA3000/vane-obsidian.git && git push -u origin main
   ```
3. **Выпустить релиз**: `git tag 1.0.0 && git push origin 1.0.0`. Workflow соберёт и выложит `main.js`, `manifest.json`, `styles.css`. Если Actions выключены: `npm ci && npm run build` и приложить три файла к релизу вручную (в описание релиза написать пару строк, см. ниже).
4. Зайти на **https://community.obsidian.md**, войти аккаунтом Obsidian (создать, если нет), в профиле **привязать GitHub**.
5. **Set up and claim → Add your plugin**, выбрать репозиторий. Панель прочитает `manifest.json` с главной ветки и релиз. Исправить то, что покажет автопроверка (после правок: новая версия + новый тег).
6. После публикации: убрать оговорку «once the plugin is listed» из `integrations/obsidian/README.md` и с сайта, написать анонс на форуме Obsidian (Share & showcase) и в Discord (#updates, нужна роль developer).

## Тексты

**Название:** Vane
**Автор:** Vane
**Ссылка на автора:** https://vaneapp.dev
**Описание (manifest, 250 знаков max):**
Post or schedule the open note, or the selected text, to the channels you connected in Vane, such as Telegram, Bluesky, Mastodon, Discord and Slack.

**Категория в каталоге:** Integrations (если панель попросит выбрать; можно добавить Productivity).

**Описание релиза 1.0.0 (в GitHub Release):**
First release. Post or schedule the open note, or the selected text, to the channels you connected in Vane. Requires a Vane account and an API key (a test key posts nothing). The plugin talks only to the Vane API at https://vaneapp.dev/api/v1, sends no telemetry and never updates itself. See the README for the full disclosures.

**Сообщение на форум (Share & showcase), заголовок:** Vane: post or schedule a note to Telegram, Bluesky, Mastodon, Discord and Slack
**Текст:**
I built a small plugin that posts the open note, or just the selected text, to the social channels you connected in Vane, now or at a time you choose. The note is turned into plain post text first (properties, comments, embeds and images are dropped; wikilinks and Markdown markers are cleaned up; hashtags stay). It works on desktop and mobile. You need a Vane account (a free one is enough to try it) and an API key; a test key checks everything and posts nothing. The plugin sends no telemetry, shows no ads and does not update itself, and it only talks to the Vane API. Source: https://github.com/ULTRAAAA3000/vane-obsidian

## Скриншоты (желательно положить в README репозитория, панель показывает его фрагмент; относительные пути переписываются)
Снять в Obsidian на реальном хранилище (я их снять не могу): 
1. Окно «Post note» с выбранными каналами и временем.
2. Настройки плагина: поле ключа и кнопка «Load channels».
Сохранить как `images/post-note.png`, `images/settings.png` и добавить в README строками `![Post note](images/post-note.png)`.

## Если автопроверка что-то нашла
Новый плагин: `npm run lint` (eslint-plugin-obsidianmd) и `npm run build` дома, как в CI. Единственное известное предупреждение: `prefer-setting-definitions` (новый декларативный API настроек), не ошибка.
