---
name: bonk-release
description: >-
  Выпуск новой релизной версии проекта Bonk с автоматическим поднятием версии (SemVer),
  обновлением документации (README.md, AGENTS.md, ARCHITECTURE.md), генерацией релизноутов
  в RELEASE_NOTES.md, проверкой тестов/сборок и пушем тега vX.Y.Z для автоматической сборки
  macOS (.dmg) и Windows (.exe) в GitHub Actions. Применять, когда пользователь просит
  "сделай релиз", "в релиз", "выпусти версию", "зарелизь" или "подними версию и запушь".
---

# Скилл релиза Bonk (`bonk-release`)

Этот скилл описывает стандартную процедуру выпуска релиза **Bonk** на GitHub.

## 1. Определение новой версии (SemVer)

1. Проверь текущую версию в `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` и последние теги:
   ```powershell
   git tag --sort=-v:refname | Select-Object -First 5
   git log $(git describe --tags --abbrev=0)..HEAD --oneline
   git status --short
   ```
2. Если пользователь не указал версию явно, выбери её сам по содержимому изменений с прошлого тега:
   - **Patch (`X.Y.Z+1`)** — фиксы багов, мелкие UX-улучшения (тултипы, стили, тексты, CI, документация).
   - **Minor (`X.Y+1.0`)** — новые режимы тренировок, новые метрики/разделы аналитики, заметные фичи.
   - **Major (`X+1.0.0`)** — только по явному запросу пользователя.

## 2. Синхронное поднятие версии

Обнови строку версии на `X.Y.Z` во всех трёх файлах:
- `package.json` -> `"version": "X.Y.Z"`
- `src-tauri/tauri.conf.json` -> `"version": "X.Y.Z"`
- `src-tauri/Cargo.toml` -> `version = "X.Y.Z"`

## 3. Релизноуты (`RELEASE_NOTES.md`)

Перезапиши `RELEASE_NOTES.md` под новую версию (русский язык, кавычки `""` вместо ёлочек). GitHub Actions workflow `.github/workflows/release.yml` автоматически прикрепляет этот файл как описание GitHub Release (`body_path: RELEASE_NOTES.md`).

Структура `RELEASE_NOTES.md`:
```markdown
## Bonk vX.Y.Z — <короткий заголовок релиза>

### Новое / Улучшения
- ...

### Исправления (если есть)
- ...

### Скачивание и запуск
- **Windows:** `Bonk-win64.exe` — автономный portable-бинарник, установка не требуется.
- **macOS:** `Bonk_X.Y.Z_aarch64.dmg` (Apple Silicon M1–M4) или `Bonk_X.Y.Z_x64.dmg` (Intel).
  - *Первый запуск на Mac (без Apple Developer подписи):* перетащите `Bonk.app` в `Applications` и выполните один раз `xattr -cr /Applications/Bonk.app`.
```

## 4. Обновление документации (`README.md`, `AGENTS.md`, `ARCHITECTURE.md`)

Перед коммитом релиза обязательно актуализируй документацию проекта:
- **`README.md`:** опиши новые заметные возможности, обнови инструкцию быстрого старта (если изменился поток работы, например калибровка/настройки) и актуальное число юнит-тестов `rhythm-core`.
- **`AGENTS.md`:** обнови заголовок "Текущий статус (`vX.Y.Z`)", перенеси реализованные пункты из плана в список готового и актуализируй число тестов.
- **`ARCHITECTURE.md`:** обнови, если добавились новые Tauri-команды, таблицы SQLite, модули `rhythm-core` или изменился DSP-пайплайн.

## 5. Обязательная проверка перед пушем

Не коммить и не пушь тег, если хоть одна проверка упала:
```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
cargo test -p rhythm-core
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
```

## 6. Коммит, пуш и тег

```powershell
git add -A
git commit -m "Release vX.Y.Z: <краткая суть релиза>"
git push origin main
git tag -a vX.Y.Z -F RELEASE_NOTES.md
git push origin vX.Y.Z
```

Если нужно переставить уже существующий тег, чтобы перезапустить GitHub Actions:
```powershell
git tag -f -a vX.Y.Z -F RELEASE_NOTES.md
git push origin :refs/tags/vX.Y.Z
git push origin vX.Y.Z
```

## 7. Отчёт пользователю

Кратко сообщи:
- номер выпущенной версии `vX.Y.Z` и хеш коммита;
- что вошло в релиз;
- что GitHub Actions уже собирает `Bonk_X.Y.Z_aarch64.dmg`, `Bonk_X.Y.Z_x64.dmg` и `Bonk-win64.exe` и прикрепит их к релизу **Bonk vX.Y.Z** с текстом из `RELEASE_NOTES.md`.
