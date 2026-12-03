import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AudioDevicesInfo,
  ClickTimbre,
  HistoryAnalytics,
  SessionConfig,
  SessionPreset,
  SessionReport,
  SessionSummary,
  SessionTickPayload,
  WeakSpotRecommendation,
} from "./types";
import { SetupView } from "./components/SetupView";
import { LiveSessionView } from "./components/LiveSessionView";
import { ResultsView } from "./components/ResultsView";
import { HistoryView } from "./components/HistoryView";
import { CalibrationModal } from "./components/CalibrationModal";

type Screen = "setup" | "live" | "results" | "history";

const STORAGE_CONFIG_KEY = "bonk:lastConfig:v1";
const STORAGE_AUDIO_KEY = "bonk:lastAudio:v1";
const STORAGE_PRESETS_KEY = "bonk:presets:v1";

const DEFAULT_CONFIG: SessionConfig = {
  minBpm: 80,
  maxBpm: 130,
  durationSec: 180,
  subdivisions: ["1/4", "1/8", "1/16", "1/32"],
  toleranceMs: 10,
  beatsPerBar: 4,
  activeClickBeats: [0, 1, 2, 3],
  minActiveBars: 4,
  maxActiveBars: 8,
  noiseFloorDb: -48,
  detectorSensitivity: 1.8,
  gapClick: "off",
  trainingMode: "randomBlocks",
  pyramidBarsPerStep: 2,
  clickTimbre: "sine",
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

function loadStoredAudio(): { input: string; output: string; channel: number } {
  try {
    const raw = window.localStorage.getItem(STORAGE_AUDIO_KEY);
    if (!raw) return { input: "", output: "", channel: 0 };
    const parsed = JSON.parse(raw);
    return {
      input: typeof parsed.input === "string" ? parsed.input : "",
      output: typeof parsed.output === "string" ? parsed.output : "",
      channel: typeof parsed.channel === "number" ? parsed.channel : 0,
    };
  } catch {
    return { input: "", output: "", channel: 0 };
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

export const App: React.FC = () => {
  const initialAudio = loadStoredAudio();
  const [screen, setScreen] = useState<Screen>("setup");
  const [config, setConfig] = useState<SessionConfig>(loadStoredConfig);
  const [presets, setPresets] = useState<SessionPreset[]>(loadStoredPresets);
  const [devices, setDevices] = useState<AudioDevicesInfo | null>(null);
  const [selectedInput, setSelectedInput] = useState<string>(initialAudio.input);
  const [selectedOutput, setSelectedOutput] = useState<string>(initialAudio.output);
  const [channelIndex, setChannelIndex] = useState<number>(initialAudio.channel);
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [inputLevel, setInputLevel] = useState<number>(0);
  const [showCalibration, setShowCalibration] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [liveTick, setLiveTick] = useState<SessionTickPayload | null>(null);
  const [report, setReport] = useState<SessionReport | null>(null);
  const [history, setHistory] = useState<SessionSummary[]>([]);
  const [analytics, setAnalytics] = useState<HistoryAnalytics | null>(null);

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
        JSON.stringify({ input: selectedInput, output: selectedOutput, channel: channelIndex })
      );
    } catch {
      // ignore
    }
  }, [selectedInput, selectedOutput, channelIndex]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(presets));
    } catch {
      // ignore
    }
  }, [presets]);

  const loadHistory = useCallback(async () => {
    try {
      const [list, stats] = await Promise.all([
        invoke<SessionSummary[]>("list_sessions"),
        invoke<HistoryAnalytics>("get_history_analytics"),
      ]);
      setHistory(list);
      setAnalytics(stats);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadDevices();
    loadHistory();
  }, [loadDevices, loadHistory]);

  // Load saved latency whenever input/output pair changes
  useEffect(() => {
    if (!selectedInput || !selectedOutput) return;
    invoke<number>("get_calibration", {
      inputDevice: selectedInput,
      outputDevice: selectedOutput,
    })
      .then((val) => setLatencyMs(val))
      .catch(() => {});
  }, [selectedInput, selectedOutput]);

  // Run lightweight input VU monitor on Setup screen (when calibration modal is closed)
  useEffect(() => {
    if (screen !== "setup" || showCalibration || !selectedInput) {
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
    const unComplete = listen<SessionReport>("session:complete", (ev) => {
      setReport(ev.payload);
      setScreen("results");
      loadHistory();
    });
    return () => {
      unTick.then((u) => u());
      unComplete.then((u) => u());
    };
  }, [loadHistory]);

  const handleStartSession = useCallback(async () => {
    setError(null);
    setLiveTick(null);
    try {
      await invoke("start_session", {
        config,
        inputDevice: selectedInput || null,
        outputDevice: selectedOutput || null,
        channelIndex,
        latencyOffsetMs: latencyMs,
      });
      setScreen("live");
    } catch (e) {
      setError(String(e));
    }
  }, [config, selectedInput, selectedOutput, channelIndex, latencyMs]);

  const handleStopSession = useCallback(async () => {
    try {
      await invoke("stop_session");
    } catch {
      // ignore
    }
  }, []);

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
        if (showCalibration) {
          setShowCalibration(false);
        } else if (screen === "results" || screen === "history") {
          setScreen("setup");
        }
        return;
      }

      if (showCalibration) return;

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
  }, [screen, showCalibration, handleStartSession, handleStopSession]);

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
          <nav className="nav-tabs">
            <button
              type="button"
              className={`nav-tab ${screen === "setup" || screen === "results" ? "active" : ""}`}
              onClick={() => setScreen("setup")}
            >
              Тренировка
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
          </nav>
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
          devices={devices}
          selectedInput={selectedInput}
          selectedOutput={selectedOutput}
          channelIndex={channelIndex}
          latencyMs={latencyMs}
          inputLevel={inputLevel}
          error={error}
          onSelectInput={(name) => {
            setSelectedInput(name);
            setChannelIndex(0);
          }}
          onSelectOutput={setSelectedOutput}
          onSelectChannel={setChannelIndex}
          onRefreshDevices={loadDevices}
          onOpenCalibration={() => setShowCalibration(true)}
          onPreviewTimbre={handlePreviewTimbre}
          onStart={handleStartSession}
        />
      )}

      {screen === "live" && (
        <LiveSessionView
          tick={liveTick}
          inputLevel={inputLevel}
          onStop={handleStopSession}
        />
      )}

      {screen === "results" && report && (
        <ResultsView
          report={report}
          selectedOutput={selectedOutput}
          onNewSession={() => setScreen("setup")}
          onRepeatSession={handleStartSession}
        />
      )}

      {screen === "history" && (
        <HistoryView
          sessions={history}
          analytics={analytics}
          onOpen={handleOpenHistorySession}
          onDelete={handleDeleteHistorySession}
          onTrainWeakSpot={handleTrainWeakSpot}
        />
      )}

      {showCalibration && (
        <CalibrationModal
          inputDevice={selectedInput}
          outputDevice={selectedOutput}
          channelIndex={channelIndex}
          currentLatencyMs={latencyMs}
          onSave={(val) => setLatencyMs(val)}
          onClose={() => setShowCalibration(false)}
        />
      )}
    </div>
  );
};

export default App;
