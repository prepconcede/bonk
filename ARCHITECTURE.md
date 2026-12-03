# ARCHITECTURE.md — Техническая документация Bonk

Подробное описание архитектуры, DSP-алгоритмов, контрактов Tauri и схемы базы данных.

---

## 1. Общая схема потоков

```text
[React UI (src/)]
   │  invoke(...)          ▲  listen("session:tick" | "session:complete" | "calibration:beat")
   ▼                       │
[Tauri Backend (src-tauri/src/lib.rs)]
   ├── AppState
   │     ├── db: Arc<Database>               (SQLite bonk.db в app_data_dir)
   │     ├── monitor_stop: Mutex<Option<Arc<AtomicBool>>>
   │     ├── session_stop: Mutex<Option<Arc<AtomicBool>>>
   │     ├── snippet_stop: Mutex<Option<Arc<AtomicBool>>>
   │     ├── input_level_bits: Arc<AtomicU32> (f32 peak amplitude [0..1])
   │     └── last_audio: Arc<Mutex<Option<LastSessionAudio>>> (буфер последней сессии в RAM)
   │
   └── [Audio Thread (src-tauri/src/audio.rs)]
         ├── Input Stream (cpal)  ──> mpsc::channel (без Mutex в RT) ──> моно-буфер Vec<f32> + VU peak
         └── Output Stream (cpal) ──> ClickSynthesizer (sample-accurate) ──> mpsc::channel ──> emit tick
               │
               ▼ (по завершении сессии / кнопке Стоп)
         [rhythm-core::analyze_session] ──> Database::save_session ──> last_audio ──> emit("session:complete")
```

---

## 2. Ядро `crates/rhythm-core`

### `models.rs`
Базовые сериализуемые структуры (`camelCase` для прямого соответствия TypeScript в `src/types.ts`):
- `Subdivision`: `Quarter ("1/4")`, `Eighth ("1/8")`, `Sixteenth ("1/16")`, `ThirtySecond ("1/32")`.
- `SessionConfig`: `min_bpm`, `max_bpm`, `duration_sec`, `subdivisions`, `tolerance_ms` (default `10.0`), `beats_per_bar` (default `4`), `active_click_beats`, `min_active_bars` (`4`), `max_active_bars` (`8`), `noise_floor_db` (default `-48.0`), `detector_sensitivity` (default `1.8`).
- `SessionPlan`: список `BlockPlan`, плоский список `ClickEvent` (с `time_ms` и `active_elapsed_ms`), `total_duration_ms` и `active_duration_ms`.
- `SessionReport`: сводные KPI, `by_subdivision`, `by_bpm_bucket`, и детальный `beats: Vec<BeatResult>`.
- `WaveformSlice`: нормализованная огибающая волны (`peaks`) вокруг выбранной доли для мини-осциллографа.

### `scheduler.rs`
`generate_session_plan(config, seed)`:
- Выбирает случайный BPM и длительность из активного пула, стараясь не повторять подряд то же значение.
- Каждый блок начинается с **2 тактов `count-in`** (`bar_index = 1..=2`, `is_count_in = true`, `is_scored_downbeat = false`, все доли слышны). Такты привыкания **не входят в `active_elapsed_ms` и таймер сессии**.
- Далее идут `4..=8` рабочих тактов (`bar_index = 1..=active_bars`), где оценивается **каждая четвертная доля** (`is_scored_downbeat = true`), а слышимость задается `active_click_beats` (`is_audible`).
- Если во время рабочего такта `active_ms >= duration_sec * 1000`, текущий рабочий такт доигрывается до конца и сессия завершается.

### `metronome.rs`
`ClickSynthesizer`:
- Переводит `ClickEvent.time_ms` в точный индекс сэмпла выходного потока `sample_index`.
- Синтезирует короткий экспоненциально затухающий синус (10–14 мс) прямо в аудио-коллбэке:
  - Count-in beat 1: `1950 Гц`
  - Count-in beat 2–4: `1300 Гц`
  - Play beat 1 (accent): `1550 Гц`
  - Play beat 2–4: `950 Гц`

### `transient.rs` (DSP-детектор без ИИ)
`detect_onsets(samples, sample_rate, cfg)`:
1. **High-Pass Biquad (Butterworth 2-го порядка, `350 Гц`)** — убирает низкочастотный гул и медленную атаку фундамента `E1`/`A1`, оставляя щелчок медиатора/хлопок.
2. **STFT (`window = 256`, `hop = 64`, Hann)** — разрешение `~1.33 мс` при 48 кГц.
3. **High-Frequency-weighted Spectral Flux** в полосе `400 Гц – 8000 Гц`.
4. **Локальный адаптивный порог + Post-onset Decay Masking:** `max(local_median(17 frames) * threshold_multiplier, noise_floor_flux)` без зависимости от глобального `max_flux` + минимальный интервал `min_ioi_ms = 25 мс` + экспоненциальная маска затухания `0.32 * prev_strength * exp(-dt / 110ms)` в течение `220 мс` после атаки (отсекает звон хвоста струны и призвуки ладов).
5. **Уточнение фронта атаки (`refine_attack_sample`):** внутри найденного фрейма ищется локальный пик отфильтрованного сигнала, затем шаг назад до точки пересечения `25%` от пика. Дает точность `< 0.5 мс` на чистых атаках.

`estimate_calibration_latency(samples, sample_rate, click_times_ms)`:
- Пропускает первые 2 клика (чтобы пользователь вошел в темп), ищет ближайший удар в окне `[-40 мс, +250 мс]` после каждого клика, возвращает медиану и количество распознанных ударов.

### `analyzer.rs`
`analyze_session(plan, samples, sample_rate, latency_offset_ms, played_until_ms, started_at)`:
- Для каждой оцениваемой доли `click.time_ms`:
  - Ожидаемое время в записи: `expected_audio_ms = click.time_ms + latency_offset_ms`.
  - Защищенный радиус поиска: `search_radius_ms = (0.45 * sub_ms).min(100.0).max(tolerance + 5.0)`.
  - **Фильтр силы в окне:** отбрасываются кандидаты слабее `25%` от самого сильного onset в этом окне, из оставшихся берётся ближайший к `expected_audio_ms`.
  - `delta_ms = onset_ms - expected_audio_ms` (`< 0` рано/спешишь, `> 0` поздно/оттягиваешь).
  - `is_hit = |delta_ms| <= tolerance_ms`.
- `build_report(...)` пересчитывает все KPI, `by_subdivision` и `by_bpm_bucket` (1–4 автоматические корзины по ширине диапазона BPM) — используется также для живого пересчета ползунком допуска на экране итогов.
- `extract_waveform_slice(...)` формирует нормализованную огибающую (`peaks`) вокруг выбранного удара (с учётом `latency_offset_ms`) для мини-осциллографа.

---

## 3. Контракты Tauri (Commands & Events)

### Commands (`src-tauri/src/lib.rs`)
| Команда | Назначение |
|---|---|
| `list_audio_devices()` | Возвращает список входных (с `channels` и `sampleRate`) и выходных устройств + дефолты. |
| `start_input_monitor(inputDevice, channelIndex)` | Запускает легкий поток замера пикового уровня входа для VU-метра. |
| `stop_input_monitor()` | Останавливает VU-метр и освобождает аудиовход. |
| `get_input_level()` | Возвращает текущий уровень входа `f32` (`0.0..1.0`). |
| `get_calibration(inputDevice, outputDevice)` | Читает сохраненную задержку (мс) из SQLite (`0.0`, если нет). |
| `set_calibration(inputDevice, outputDevice, latencyMs)` | Сохраняет ручную/автоматическую задержку в SQLite. |
| `run_calibration(inputDevice, outputDevice, channelIndex)` | Проигрывает 10 кликов в 100 BPM, записывает вход, считает медиану задержки и сохраняет в SQLite. |
| `start_session(config, inputDevice, outputDevice, channelIndex, latencyOffsetMs)` | Генерирует `SessionPlan` и запускает аудио-поток сессии. |
| `stop_session()` | Досрочно завершает сессию (анализ все равно запускается по сыгранной части). |
| `list_sessions()` | Возвращает до 100 последних `SessionSummary` из SQLite. |
| `get_session_report(sessionId)` | Восстанавливает полный `SessionReport` по `beat_events` из SQLite. |
| `delete_session(sessionId)` | Удаляет сессию каскадно (`ON DELETE CASCADE`). |
| `recalculate_report(report, newToleranceMs)` | Пересчитывает % попаданий и разбивки под новое окно допуска без изменения БД. |
| `has_session_audio(sessionId)` | Проверяет, доступен ли в RAM аудио-буфер указанной сессии (для разбора промахов). |
| `get_beat_waveform(targetMs, detectedMs, toleranceMs)` | Возвращает `WaveformSlice` (`±130 мс`) вокруг выбранной доли для мини-осциллографа. |
| `play_beat_snippet(targetMs, outputDevice)` | Воспроизводит ~2 сек выровненного DI + синтезированного клика вокруг выбранной доли. |
| `stop_beat_snippet()` | Останавливает текущее воспроизведение фрагмента. |

### Events (Backend -> Frontend)
- `calibration:beat` (`number`: `1..10`) — номер текущего клика в калибровке.
- `session:tick` (`SessionTickPayload`) — приходит на каждый клик метронома (BPM, длительность, фаза `isCountIn`, номер такта и доли, `elapsedMs`, `totalMs`).
- `session:complete` (`SessionReport`) — приходит после окончания сессии, анализа транзиентов и записи в SQLite.

---

## 4. Схема SQLite (`bonk.db`)

Расположение на Windows: `%APPDATA%\com.ivank.bonk\bonk.db`.

- `device_calibrations(input_device, output_device, latency_ms, updated_at)` — PK `(input_device, output_device)`.
- `sessions(id, started_at, duration_sec, min_bpm, max_bpm, tolerance_ms, hit_rate, mean_offset_ms, std_dev_ms, total_beats, missed_beats)`.
- `session_blocks(id, session_id, block_index, bpm, subdivision, count_in_bars, active_bars)`.
- `beat_events(id, session_id, block_index, bar_index, beat_in_bar, bpm, subdivision, target_ms, detected_ms, delta_ms, is_hit, is_missed)`.

**Для будущей аналитики:** таблица `beat_events` хранит каждый оцененный такт со связкой `(bpm, subdivision, bar_index, delta_ms)`. Это позволяет без миграций строить запросы вроде:
- тренд `mean_offset_ms` и `std_dev_ms` по датам;
- деградация тайминга к концу блока (`bar_index = 1..2` vs `bar_index = 6..8`);
- пороговый BPM, после которого ломаются `1/16` или `1/32`.

---

## 5. Платформенные заметки

### Windows (ASIO vs WASAPI)
- `cpal` по умолчанию использует WASAPI Shared Mode.
- Если REAPER запущен с эксклюзивным ASIO-драйвером без multi-client поддержки, открытие того же интерфейса из Bonk вернет ошибку открытия потока. Решение: multi-client ASIO-драйвер карты, директ-мониторинг, либо standalone-плагин в WASAPI Shared Mode.

### macOS и CI/CD (GitHub Actions)
- `src-tauri/Info.plist` содержит `NSMicrophoneUsageDescription` (обязательно для доступа к CoreAudio-входу).
- `src-tauri/icons/icon.icns` + `src-tauri/tauri.macos.conf.json` (`bundle.active = true`, `targets: ["dmg", "app"]`).
- `.github/workflows/release.yml` собирает macOS Apple Silicon (`aarch64-apple-darwin`), macOS Intel (`x86_64-apple-darwin`) и Windows portable `.exe` по тегу `v*` (с публикацией в GitHub Releases) или вручную через `workflow_dispatch`.
- Без Apple Developer подписи при первом запуске на macOS нужно выполнить `xattr -cr /Applications/Bonk.app`.

### Будущий порт на Android
- `src-tauri/src/lib.rs` уже содержит `#[cfg_attr(mobile, tauri::mobile_entry_point)]` и `[lib] crate-type = ["staticlib", "cdylib", "rlib"]`.
- `cpal` поддерживает Android через Oboe/AAudio.
- Для сборки под Android потребуется:
  1. Установить Android Studio / SDK / NDK и Rust Android targets (`aarch64-linux-android`).
  2. Выполнить `npm run tauri android init`.
  3. Добавить разрешение `android.permission.RECORD_AUDIO` в `AndroidManifest.xml` и запрос runtime-разрешения перед стартом записи/мониторинга.
  4. Проверить работу калибровки с микрофоном телефона (на Android типичная задержка 60–140 мс, текущее окно калибровки до `+250 мс` это уже покрывает).
