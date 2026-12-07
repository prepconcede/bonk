import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AudioDevicesInfo,
  ClickTimbre,
  GamificationSummary,
  HistoryAnalytics,
  isExamMode,
  LiveFeedbackPayload,
  SessionConfig,
  SessionPreset,
  SessionReport,
  SessionSummary,
  SessionTickPayload,
  Trophy,
  UpdateInfo,
  WeakSpotRecommendation,
} from "./types";
import { SetupView } from "./components/SetupView";
import { LiveSessionView } from "./components/LiveSessionView";
import { ResultsView } from "./components/ResultsView";
import { HistoryView } from "./components/HistoryView";
import { ReminderSettings, TrophiesView } from "./components/TrophiesView";
import { SettingsView } from "./components/SettingsView";
import { StreakSplash } from "./components/StreakSplash";
import { OnboardingModal } from "./components/OnboardingModal";
import { CalibrationModal } from "./components/CalibrationModal";
import { UpdateModal } from "./components/UpdateModal";

type Screen = "setup" | "live" | "results" | "history" | "trophies" | "settings";

const STORAGE_CONFIG_KEY = "bonk:lastConfig:v1";
const STORAGE_AUDIO_KEY = "bonk:lastAudio:v1";
const STORAGE_PRESETS_KEY = "bonk:presets:v1";
const STORAGE_REMINDER_KEY = "bonk:reminder:v1";
const STORAGE_LAST_NOTIFIED_KEY = "bonk:lastNotifiedDate:v1";
const STORAGE_ONBOARDED_KEY = "bonk:onboarded:v1";
const STORAGE_LAST_SPLASH_KEY = "bonk:lastSplashDate:v1";

function getLocalTodayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

const DEFAULT_CONFIG: SessionConfig = {
  minBpm: 80,
  maxBpm: 130,
  durationSec: 180,
  subdivisions: ["1/4", "1/8", "1/16", "1/32"],
  toleranceMs: 10,
  beatsPerBar: 4,
  beatUnit: 4,
  activeClickBeats: [0, 1, 2, 3],
  minActiveBars: 4,
  maxActiveBars: 8,
  noiseFloorDb: -48,
  detectorSensitivity: 1.8,
  gapClick: "off",
  trainingMode: "randomBlocks",
  pyramidBarsPerStep: 2,
  clickTimbre: "sine",
  startBpm: 90,
  adaptiveStepBpm: 5,
  adaptiveEvalBars: 2,
  adaptiveDownThreshold: 60,
  adaptiveUpThreshold: 85,
  showLiveFeedback: true,
  rampEndBpm: 140,
  rampStepBpm: 5,
  rampEveryBars: 4,
  adaptiveStrategy: "speedTrainer",
  clickSubdivisions: false,
  scoreSubdivisions: false,
};

function loadStoredConfig(): SessionConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function loadStoredAudio(): {
  input: string;
  output: string;
  channel: number;
  bufferSizeFrames: number | null;
} {
  try {
    const raw = window.localStorage.getItem(STORAGE_AUDIO_KEY);
    if (!raw) return { input: "", output: "", channel: 0, bufferSizeFrames: null };
    const parsed = JSON.parse(raw);
    const buf =
      typeof parsed.bufferSizeFrames === "number" &&
      Number.isFinite(parsed.bufferSizeFrames) &&
      parsed.bufferSizeFrames >= 64
        ? parsed.bufferSizeFrames
        : null;
    return {
      input: typeof parsed.input === "string" ? parsed.input : "",
      output: typeof parsed.output === "string" ? parsed.output : "",
      channel: typeof parsed.channel === "number" ? parsed.channel : 0,
      bufferSizeFrames: buf,
    };
  } catch {
    return { input: "", output: "", channel: 0, bufferSizeFrames: null };
  }
}

function loadStoredPresets(): SessionPreset[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((p: SessionPreset) => ({
      ...p,
      config: { ...DEFAULT_CONFIG, ...p.config },
    }));
  } catch {
    return [];
  }
}

function loadStoredReminder(): ReminderSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_REMINDER_KEY);
    if (!raw) return { enabled: false, time: "20:00" };
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : false,
      time: typeof parsed.time === "string" && /^\d{2}:\d{2}$/.test(parsed.time) ? parsed.time : "20:00",
    };
  } catch {
    return { enabled: false, time: "20:00" };
  }
}

export const App: React.FC = () => {
  const initialAudio = loadStoredAudio();
  const [screen, setScreen] = useState<Screen>("setup");
  const [config, setConfig] = useState<SessionConfig>(loadStoredConfig);
  const [presets, setPresets] = useState<SessionPreset[]>(loadStoredPresets);
  const [devices, setDevices] = useState<AudioDevicesInfo | null>(null);
  const [selectedInput, setSelectedInput] = useState<string>(initialAudio.input);
  const [selectedOutput, setSelectedOutput] = useState<string>(initialAudio.output);
  const [channelIndex, setChannelIndex] = useState<number>(initialAudio.channel);
  const [bufferSizeFrames, setBufferSizeFrames] = useState<number | null>(
    initialAudio.bufferSizeFrames
  );
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [isCalibrated, setIsCalibrated] = useState<boolean>(false);
  const [inputLevel, setInputLevel] = useState<number>(0);
  const [showCalibration, setShowCalibration] = useState<boolean>(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [updateCheckError, setUpdateCheckError] = useState<string | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [liveTick, setLiveTick] = useState<SessionTickPayload | null>(null);
  const [liveFeedback, setLiveFeedback] = useState<LiveFeedbackPayload | null>(null);
  const [liveHistory, setLiveHistory] = useState<LiveFeedbackPayload[]>([]);
  const [report, setReport] = useState<SessionReport | null>(null);
  const [history, setHistory] = useState<SessionSummary[]>([]);
  const [analytics, setAnalytics] = useState<HistoryAnalytics | null>(null);
  const [historyOnlyDownbeats, setHistoryOnlyDownbeats] = useState<boolean>(false);
  const [gamification, setGamification] = useState<GamificationSummary | null>(null);
  const [newlyUnlocked, setNewlyUnlocked] = useState<Trophy[]>([]);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(STORAGE_ONBOARDED_KEY) !== "true";
    } catch {
      return false;
    }
  });
  const [showStreakSplash, setShowStreakSplash] = useState<boolean>(false);
  const [reminder, setReminder] = useState<ReminderSettings>(loadStoredReminder);
  const prevUnlockedIdsRef = useRef<Set<string>>(new Set());
  const splashCheckedRef = useRef<boolean>(false);

  const loadDevices = useCallback(async () => {
    try {
      const info = await invoke<AudioDevicesInfo>("list_audio_devices");
      setDevices(info);
      setSelectedInput((prev) => {
        if (prev && info.inputs.some((d) => d.name === prev)) return prev;
        return info.defaultInput || info.inputs[0]?.name || "";
      });
      setSelectedOutput((prev) => {
        if (prev && info.outputs.some((d) => d.name === prev)) return prev;
        return info.defaultOutput || info.outputs[0]?.name || "";
      });
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // Persist config, audio selection, and presets to localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // ignore
    }
  }, [config]);

  useEffect(() => {
    if (!selectedInput && !selectedOutput) return;
    try {
      window.localStorage.setItem(
        STORAGE_AUDIO_KEY,
        JSON.stringify({
          input: selectedInput,
          output: selectedOutput,
          channel: channelIndex,
          bufferSizeFrames,
        })
      );
    } catch {
      // ignore
    }
  }, [selectedInput, selectedOutput, channelIndex, bufferSizeFrames]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(presets));
    } catch {
      // ignore
    }
  }, [presets]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_REMINDER_KEY, JSON.stringify(reminder));
    } catch {
      // ignore
    }
  }, [reminder]);

  // Daily reminder check every 30s while app is running
  useEffect(() => {
    if (!reminder.enabled || !gamification) return;
    const checkReminder = () => {
      if (gamification.streak.practicedToday) return;
      const now = new Date();
      const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
        now.getDate()
      ).padStart(2, "0")}`;
      if (window.localStorage.getItem(STORAGE_LAST_NOTIFIED_KEY) === todayKey) return;

      const [hh, mm] = reminder.time.split(":").map(Number);
      const nowMins = now.getHours() * 60 + now.getMinutes();
      const targetMins = (hh || 20) * 60 + (mm || 0);
      if (nowMins >= targetMins) {
        window.localStorage.setItem(STORAGE_LAST_NOTIFIED_KEY, todayKey);
        const body =
          gamification.streak.currentStreakDays > 0
            ? `Твой стрик ${gamification.streak.currentStreakDays} дн. ждёт! Зайди на 3-минутный экзамен, чтобы не потушить огонёк.`
            : "Время размять правую руку — сдай один экзамен в Bonk и запусти стрик!";
        invoke("send_practice_notification", {
          title: "Bonk — пора на тренировку! 🔥",
          body,
        }).catch(() => {});
      }
    };
    checkReminder();
    const timer = window.setInterval(checkReminder, 30_000);
    return () => window.clearInterval(timer);
  }, [reminder, gamification]);

  const loadHistory = useCallback(async (checkNewUnlocks = false, onlyDownbeatsOverride?: boolean) => {
    const onlyDownbeats = onlyDownbeatsOverride ?? historyOnlyDownbeats;
    try {
      const [list, stats, gam] = await Promise.all([
        invoke<SessionSummary[]>("list_sessions"),
        invoke<HistoryAnalytics>("get_history_analytics", { onlyDownbeats }),
        invoke<GamificationSummary>("get_gamification"),
      ]);
      setHistory(list);
      setAnalytics(stats);
      setGamification(gam);

      const nowUnlocked = new Set(gam.trophies.filter((t) => t.unlocked).map((t) => t.id));
      if (checkNewUnlocks) {
        const fresh = gam.trophies.filter(
          (t) => t.unlocked && !prevUnlockedIdsRef.current.has(t.id)
        );
        setNewlyUnlocked(fresh);
      }
      prevUnlockedIdsRef.current = nowUnlocked;
      if (!splashCheckedRef.current) {
        splashCheckedRef.current = true;
        try {
          const isOnboarded = window.localStorage.getItem(STORAGE_ONBOARDED_KEY) === "true";
          const today = getLocalTodayKey();
          const lastSplash = window.localStorage.getItem(STORAGE_LAST_SPLASH_KEY);
          if (isOnboarded && lastSplash !== today) {
            window.localStorage.setItem(STORAGE_LAST_SPLASH_KEY, today);
            setShowStreakSplash(true);
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }, [historyOnlyDownbeats]);

  const checkUpdates = useCallback(async (silent = false) => {
    setCheckingUpdate(true);
    if (!silent) setUpdateCheckError(null);
    try {
      const info = await invoke<UpdateInfo>("check_for_updates");
      setUpdateInfo(info);
    } catch (e) {
      if (!silent) setUpdateCheckError(String(e));
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  useEffect(() => {
    loadDevices();
    loadHistory();
    const timer = window.setTimeout(() => {
      checkUpdates(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [loadDevices, loadHistory, checkUpdates]);

  // Load saved latency whenever input/output pair changes
  useEffect(() => {
    if (!selectedInput || !selectedOutput) return;
    invoke<number | null>("get_calibration", {
      inputDevice: selectedInput,
      outputDevice: selectedOutput,
    })
      .then((val) => {
        if (val === null) {
          setLatencyMs(0);
          setIsCalibrated(false);
        } else {
          setLatencyMs(val);
          setIsCalibrated(true);
        }
      })
      .catch(() => {});
  }, [selectedInput, selectedOutput]);

  // Run lightweight input VU monitor on Setup & Settings screens (when calibration modal is closed)
  useEffect(() => {
    if ((screen !== "setup" && screen !== "settings") || showCalibration || !selectedInput) {
      invoke("stop_input_monitor").catch(() => {});
      return;
    }

    let cancelled = false;
    invoke("start_input_monitor", {
      inputDevice: selectedInput,
      channelIndex,
    }).catch((e) => {
      if (!cancelled) setError(String(e));
    });

    const interval = window.setInterval(() => {
      invoke<number>("get_input_level")
        .then((lvl) => {
          if (!cancelled) setInputLevel(lvl);
        })
        .catch(() => {});
    }, 60);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      invoke("stop_input_monitor").catch(() => {});
    };
  }, [screen, showCalibration, selectedInput, channelIndex]);

  // Poll input level during Live session too
  useEffect(() => {
    if (screen !== "live") return;
    const interval = window.setInterval(() => {
      invoke<number>("get_input_level")
        .then(setInputLevel)
        .catch(() => {});
    }, 60);
    return () => window.clearInterval(interval);
  }, [screen]);

  // Listen to backend session events
  useEffect(() => {
    const unTick = listen<SessionTickPayload>("session:tick", (ev) => {
      setLiveTick(ev.payload);
    });
    const unFeedback = listen<LiveFeedbackPayload>("session:live-feedback", (ev) => {
      setLiveFeedback(ev.payload);
      setLiveHistory((prev) => [...prev.slice(-23), ev.payload]);
    });
    const unComplete = listen<SessionReport>("session:complete", (ev) => {
      setReport(ev.payload);
      setScreen("results");
      loadHistory(isExamMode(ev.payload.trainingMode));
    });
    return () => {
      unTick.then((u) => u());
      unFeedback.then((u) => u());
      unComplete.then((u) => u());
    };
  }, [loadHistory]);

  const handleStartSession = useCallback(async () => {
    setError(null);
    setLiveTick(null);
    setLiveFeedback(null);
    setLiveHistory([]);
    setNewlyUnlocked([]);
    try {
      await invoke("start_session", {
        config,
        inputDevice: selectedInput || null,
        outputDevice: selectedOutput || null,
        channelIndex,
        bufferSizeFrames,
        latencyOffsetMs: latencyMs,
      });
      setScreen("live");
    } catch (e) {
      setError(String(e));
    }
  }, [config, selectedInput, selectedOutput, channelIndex, bufferSizeFrames, latencyMs]);

  const handleSetLiveBpm = useCallback((bpm: number) => {
    const clamped = Math.max(30, Math.min(300, Math.round(bpm)));
    invoke("set_live_bpm", { bpm: clamped }).catch(() => {});
  }, []);

  const handleStopSession = useCallback(async () => {
    try {
      await invoke("stop_session");
    } catch {
      // ignore
    }
  }, [historyOnlyDownbeats]);

  const handleSavePreset = (name: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPresets((prev) => [...prev, { id, name, config: { ...config } }]);
  };

  const handleDeletePreset = (id: string) => {
    setPresets((prev) => prev.filter((p) => p.id !== id));
  };

  const handlePreviewTimbre = (timbre: ClickTimbre) => {
    invoke("preview_click_timbre", {
      timbre,
      outputDevice: selectedOutput || null,
    }).catch(() => {});
  };

  // Global keyboard shortcuts (Space: start/stop, R: repeat from results, Esc: back/close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

      if (e.code === "Escape") {
        if (showUpdateModal) {
          setShowUpdateModal(false);
        } else if (showStreakSplash) {
          setShowStreakSplash(false);
        } else if (showCalibration) {
          setShowCalibration(false);
        } else if (
          screen === "results" ||
          screen === "history" ||
          screen === "trophies" ||
          screen === "settings"
        ) {
          setScreen("setup");
        }
        return;
      }

      if (showCalibration || showStreakSplash || showOnboarding || showUpdateModal) return;

      if (e.code === "Space" && (screen === "setup" || screen === "live")) {
        e.preventDefault();
        e.stopPropagation();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        if (screen === "setup") {
          handleStartSession();
        } else {
          handleStopSession();
        }
      } else if (e.code === "KeyR" && screen === "results") {
        e.preventDefault();
        handleStartSession();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [screen, showCalibration, showStreakSplash, showOnboarding, showUpdateModal, handleStartSession, handleStopSession]);

  const handleOpenHistorySession = async (id: number) => {
    try {
      const rep = await invoke<SessionReport | null>("get_session_report", { sessionId: id });
      if (rep) {
        setReport(rep);
        setScreen("results");
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const handleDeleteHistorySession = async (id: number) => {
    try {
      await invoke("delete_session", { sessionId: id });
      loadHistory();
    } catch {
      // ignore
    }
  };

  const handleClearHistory = async () => {
    try {
      await invoke("clear_sessions");
      setReport(null);
      loadHistory();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleTrainWeakSpot = (weak: WeakSpotRecommendation) => {
    setConfig((prev) => ({
      ...prev,
      minBpm: weak.minBpm,
      maxBpm: weak.maxBpm,
      subdivisions: [weak.subdivision],
      trainingMode: "randomBlocks",
    }));
    setScreen("setup");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div
          className="brand"
          style={{ cursor: screen !== "live" ? "pointer" : "default" }}
          onClick={() => {
            if (screen !== "live") setScreen("setup");
          }}
        >
          <img src="/bonk-icon.png" alt="Bonk" className="brand-icon" />
          <div className="brand-text">
            <span className="brand-title">BONK</span>
            <span className="brand-tagline">RHYTHM POLICE</span>
          </div>
        </div>

        {screen !== "live" && (
          <>
            <nav className="nav-tabs">
              <button
                type="button"
                className={`nav-tab ${screen === "setup" || screen === "results" ? "active" : ""}`}
                onClick={() => setScreen("setup")}
              >
                Главная
              </button>
              <button
                type="button"
                className={`nav-tab ${screen === "history" ? "active" : ""}`}
                onClick={() => {
                  loadHistory();
                  setScreen("history");
                }}
              >
                История ({history.length})
              </button>
              <button
                type="button"
                className={`nav-tab ${screen === "trophies" ? "active" : ""}`}
                onClick={() => {
                  loadHistory();
                  setScreen("trophies");
                }}
              >
                Трофеи
                {gamification
                  ? ` (${gamification.unlockedCount}/${gamification.totalCount})`
                  : ""}
              </button>
              <button
                type="button"
                className={`nav-tab ${screen === "settings" ? "active" : ""}`}
                onClick={() => setScreen("settings")}
              >
                Настройки
              </button>
            </nav>

            <div className="row" style={{ gap: 8 }}>
              {updateInfo?.hasUpdate && (
                <button
                  type="button"
                  className="pill active"
                  style={{
                    padding: "4px 10px",
                    fontSize: 12,
                    fontFamily: "var(--mono)",
                    fontWeight: 700,
                    whiteSpace: "nowrap",
                  }}
                  title={`Доступно обновление Bonk v${updateInfo.latestVersion}`}
                  onClick={() => setShowUpdateModal(true)}
                >
                  ↑ v{updateInfo.latestVersion}
                </button>
              )}

              {gamification && (
                <button
                  type="button"
                  className={`streak-header-pill ${
                    gamification.streak.currentStreakDays > 0 ? "active" : ""
                  }`}
                  title="Ежедневный стрик экзаменов"
                  onClick={() => {
                    loadHistory();
                    setScreen("trophies");
                  }}
                >
                  🔥 <span className="mono">{gamification.streak.currentStreakDays}</span>
                </button>
              )}
            </div>
          </>
        )}
      </header>

      {screen === "setup" && (
        <SetupView
          config={config}
          onChangeConfig={setConfig}
          presets={presets}
          onSavePreset={handleSavePreset}
          onApplyPreset={(p) => setConfig({ ...p.config })}
          onDeletePreset={handleDeletePreset}
          selectedInput={selectedInput}
          selectedOutput={selectedOutput}
          channelIndex={channelIndex}
          latencyMs={latencyMs}
          isCalibrated={isCalibrated}
          inputLevel={inputLevel}
          error={error}
          onOpenCalibration={() => setShowCalibration(true)}
          onOpenSettings={() => setScreen("settings")}
          onStart={handleStartSession}
        />
      )}

      {screen === "live" && (
        <LiveSessionView
          tick={liveTick}
          feedback={liveFeedback}
          feedbackHistory={liveHistory}
          config={config}
          inputLevel={inputLevel}
          onSetLiveBpm={handleSetLiveBpm}
          onStop={handleStopSession}
        />
      )}

      {screen === "results" && report && (
        <ResultsView
          report={report}
          selectedOutput={selectedOutput}
          newlyUnlocked={newlyUnlocked}
          onNewSession={() => setScreen("setup")}
          onRepeatSession={handleStartSession}
          onOpenTrophies={() => setScreen("trophies")}
        />
      )}

      {screen === "history" && (
        <HistoryView
          sessions={history}
          analytics={analytics}
          onlyDownbeats={historyOnlyDownbeats}
          onToggleOnlyDownbeats={(next) => {
            setHistoryOnlyDownbeats(next);
            loadHistory(false, next);
          }}
          onOpen={handleOpenHistorySession}
          onDelete={handleDeleteHistorySession}
          onClearAll={handleClearHistory}
          onTrainWeakSpot={handleTrainWeakSpot}
        />
      )}

      {screen === "trophies" && (
        <TrophiesView
          gamification={gamification}
          onStartExam={() => {
            setConfig((prev) => ({
              ...prev,
              trainingMode: isExamMode(prev.trainingMode) ? prev.trainingMode : "randomBlocks",
            }));
            setScreen("setup");
          }}
        />
      )}

      {screen === "settings" && (
        <SettingsView
          config={config}
          onChangeConfig={setConfig}
          devices={devices}
          selectedInput={selectedInput}
          selectedOutput={selectedOutput}
          channelIndex={channelIndex}
          bufferSizeFrames={bufferSizeFrames}
          latencyMs={latencyMs}
          isCalibrated={isCalibrated}
          inputLevel={inputLevel}
          reminder={reminder}
          onSelectInput={(name) => {
            setSelectedInput(name);
            setChannelIndex(0);
          }}
          onSelectOutput={setSelectedOutput}
          onSelectChannel={setChannelIndex}
          onSelectBufferSize={setBufferSizeFrames}
          onRefreshDevices={loadDevices}
          onOpenCalibration={() => setShowCalibration(true)}
          onPreviewTimbre={handlePreviewTimbre}
          onChangeReminder={setReminder}
          updateInfo={updateInfo}
          checkingUpdate={checkingUpdate}
          updateCheckError={updateCheckError}
          onCheckUpdates={() => checkUpdates(false)}
          onOpenUpdateModal={() => setShowUpdateModal(true)}
          onTestReminder={async () => {
            await invoke("send_practice_notification", {
              title: "Bonk — проверка напоминания 🔥",
              body: "Отлично работает! Напомним зайти и сдать экзамен в выбранное время.",
            }).catch(() => {});
          }}
        />
      )}

      {showOnboarding && screen !== "live" && (
        <OnboardingModal
          devices={devices}
          selectedInput={selectedInput}
          selectedOutput={selectedOutput}
          channelIndex={channelIndex}
          inputLevel={inputLevel}
          clickTimbre={config.clickTimbre}
          reminder={reminder}
          onSelectInput={(name) => {
            setSelectedInput(name);
            setChannelIndex(0);
          }}
          onSelectOutput={setSelectedOutput}
          onSelectChannel={setChannelIndex}
          onSelectTimbre={(t) => {
            setConfig((prev) => ({ ...prev, clickTimbre: t }));
            handlePreviewTimbre(t);
          }}
          onChangeReminder={setReminder}
          onComplete={() => {
            try {
              window.localStorage.setItem(STORAGE_ONBOARDED_KEY, "true");
              window.localStorage.setItem(STORAGE_LAST_SPLASH_KEY, getLocalTodayKey());
            } catch {
              // ignore
            }
            setShowOnboarding(false);
          }}
        />
      )}

      {showStreakSplash && !showOnboarding && gamification && screen !== "live" && (
        <StreakSplash
          gamification={gamification}
          onClose={() => setShowStreakSplash(false)}
        />
      )}

      {showCalibration && (
        <CalibrationModal
          inputDevice={selectedInput}
          outputDevice={selectedOutput}
          channelIndex={channelIndex}
          bufferSizeFrames={bufferSizeFrames}
          clickTimbre={config.clickTimbre}
          noiseFloorDb={config.noiseFloorDb}
          detectorSensitivity={config.detectorSensitivity}
          currentLatencyMs={latencyMs}
          onSave={(val) => {
            setLatencyMs(val);
            setIsCalibrated(true);
          }}
          onClose={() => setShowCalibration(false)}
        />
      )}

      {showUpdateModal && updateInfo && (
        <UpdateModal update={updateInfo} onClose={() => setShowUpdateModal(false)} />
      )}
    </div>
  );
};

export default App;
