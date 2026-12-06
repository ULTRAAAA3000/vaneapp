# Плагин Vane for Obsidian: как выложить в каталог сообщества

Каталог Obsidian (https://community.obsidian.md) берёт плагин из **отдельного публичного репозитория на GitHub**: `manifest.json`, `README.md` и `LICENSE` должны лежать в корне этого репозитория, а в нём должен быть релиз с файлами `main.js`, `manifest.json`, `styles.css`. Основной репозиторий Vane закрытый и плагин лежит в подпапке, поэтому репозиторий для каталога отдельный.

## Что уже готово
- `integrations/obsidian/` — исходник плагина (как и раньше: сборка `npm run build:obsidian`, скачивание с сайта `public/downloads/vane-for-obsidian.zip`).
- `integrations/obsidian-repo/` — **точное содержимое публичного репозитория**: исходники (`src/`), `manifest.json`, `versions.json`, `styles.css`, `LICENSE` (MIT), `README.md` (с обязательными разделами про сеть, аккаунт, ключ, телеметрию), `package.json`, сборка esbuild, линтер каталога `eslint-plugin-obsidianmd`, GitHub Actions `release.yml`. `npm run build:obsidian` держит файлы исходников в `obsidian-repo` идентичными `integrations/obsidian`, а `npm run test:unit` падает, если они разошлись.
- Проверено: линтер каталога (`eslint-plugin-obsidianmd` 0.6.0) без ошибок, `tsc` на настоящих типах `obsidian` 1.16 без ошибок, сборка, юнит-тесты конвертера и API. Одно предупреждение (не ошибка): `prefer-setting-definitions` — новый декларативный API настроек (Obsidian 1.13+); на него можно перейти позже, тогда поднять `minAppVersion`.
- Исправлено под требования каталога: описание в `manifest.json` без устаревшего списка сетей (раньше в нём был X, которого в Vane ещё нет), до 250 символов и с точкой; имена команд без названия плагина (Obsidian сам добавляет «Vane: »); в README раздел Disclosures (сеть, аккаунт, где лежит ключ, нет телеметрии и рекламы); LICENSE; вместо управляющего символа в регулярном выражении теперь `\uE000`.
- Проверено: `id: vane` и название «Vane» не встречаются в публичном списке плагинов (11 232 записей на 5 декабря 2026).

## Что нужно сделать владельцу
1. На GitHub создать **публичный пустой** репозиторий `ULTRAAAA3000/vane-obsidian` (без README и лицензии). Имя может быть любым, но в `esbuild.config.mjs` и `scripts/build-obsidian-plugin.mjs` в баннере указан именно этот адрес.
2. Залить в него содержимое `integrations/obsidian-repo/`:
   `cd integrations/obsidian-repo && git init -b main && git add -A && git commit -m "Vane for Obsidian 1.0.0" && git remote add origin https://github.com/ULTRAAAA3000/vane-obsidian.git && git push -u origin main`
   (или дать мне токен с доступом к этому репозиторию, и я залью сам).
3. Создать релиз `1.0.0`: `git tag 1.0.0 && git push origin 1.0.0`. Workflow соберёт плагин и выложит релиз с `main.js`, `manifest.json`, `styles.css`. Тег обязан совпадать с `version` в `manifest.json` (без `v`). Если Actions выключены, собрать вручную (`npm ci && npm run build`) и приложить три файла к релизу на странице GitHub.
4. Открыть https://community.obsidian.md, войти аккаунтом Obsidian, привязать GitHub, добавить плагин (репозиторий `ULTRAAAA3000/vane-obsidian`). Автоматическая проверка покажет, что поправить; после правок выпустить новую версию (`npm version patch`, тег) — повторно подавать не нужно.
5. Когда плагин опубликуют: убрать из `integrations/obsidian/README.md` и сайта оговорку «once the plugin is listed», объявить в форуме (Share & showcase) и в Discord (#updates, нужна роль developer).

## Как обновлять потом
Правим `integrations/obsidian/src`, `npm run build:obsidian` (обновит `main.js`, zip для сайта и копии в `obsidian-repo`), `npm run test:unit`. Затем в репозитории плагина: скопировать изменённые файлы из `integrations/obsidian-repo`, `npm version patch` (поднимет версию в `manifest.json` и `versions.json`), `git push --follow-tags`, workflow выпустит релиз.

## Правила каталога, которые важно не нарушить
Без телеметрии, рекламы, самообновления и обфускации; сетевые обращения и аккаунт описаны в README; `fundingUrl` только если принимаем донаты; описание ≤ 250 символов, с точкой; в названиях команд нет имени плагина; `id` без слова `obsidian`; не использовать Node.js API (иначе `isDesktopOnly: true`). Полные тексты: https://docs.obsidian.md/community-directory/submission-requirements-for-plugins и https://docs.obsidian.md/Developer+policies
