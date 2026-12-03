export type Subdivision = "1/4" | "1/8" | "1/8T" | "1/16" | "1/16T" | "1/32";

export const ALL_SUBDIVISIONS: Subdivision[] = ["1/4", "1/8", "1/8T", "1/16", "1/16T", "1/32"];

export type GapClickMode = "off" | "twoOnTwoOff" | "threeOnOneOff" | "random";
export type TrainingMode = "randomBlocks" | "pyramid";
export type ClickTimbre = "sine" | "woodblock" | "rimshot" | "hiHat";

export interface InputDeviceInfo {
  name: string;
  channels: number;
  sampleRate: number;
}

export interface OutputDeviceInfo {
  name: string;
  sampleRate: number;
}

export interface AudioDevicesInfo {
  inputs: InputDeviceInfo[];
  outputs: OutputDeviceInfo[];
  defaultInput: string | null;
  defaultOutput: string | null;
}

export interface SessionConfig {
  minBpm: number;
  maxBpm: number;
  durationSec: number;
  subdivisions: Subdivision[];
  toleranceMs: number;
  beatsPerBar: number;
  activeClickBeats: number[];
  minActiveBars: number;
  maxActiveBars: number;
  noiseFloorDb: number;
  detectorSensitivity: number;
  gapClick: GapClickMode;
  trainingMode: TrainingMode;
  pyramidBarsPerStep: number;
  clickTimbre: ClickTimbre;
}

export interface SessionPreset {
  id: string;
  name: string;
  config: SessionConfig;
}

export interface WaveformSlice {
  startMs: number;
  endMs: number;
  targetMs: number;
  detectedMs: number | null;
  toleranceMs: number;
  peaks: number[];
}

export interface SessionTickPayload {
  blockIndex: number;
  totalBlocks: number;
  barIndex: number;
  activeBars: number;
  beatInBar: number;
  beatsPerBar: number;
  isCountIn: boolean;
  isAudible: boolean;
  bpm: number;
  subdivision: Subdivision;
  nextSubdivision: Subdivision | null;
  elapsedMs: number;
  totalMs: number;
}

export interface BeatResult {
  blockIndex: number;
  barIndex: number;
  beatInBar: number;
  bpm: number;
  subdivision: Subdivision;
  targetMs: number;
  detectedMs: number | null;
  deltaMs: number | null;
  isHit: boolean;
  isMissed: boolean;
  isAudible: boolean;
}

export interface GroupTimingStats {
  total: number;
  hits: number;
  missed: number;
  hitRate: number;
  meanOffsetMs: number | null;
  stdDevMs: number | null;
}

export interface AudibilityComparison {
  audible: GroupTimingStats;
  silent: GroupTimingStats;
}

export interface SubdivisionStats {
  subdivision: Subdivision;
  total: number;
  hits: number;
  missed: number;
  hitRate: number;
  meanOffsetMs: number | null;
  stdDevMs: number | null;
}

export interface BpmBucketStats {
  label: string;
  minBpm: number;
  maxBpm: number;
  total: number;
  hits: number;
  missed: number;
  hitRate: number;
  meanOffsetMs: number | null;
}

export interface SessionReport {
  id: number | null;
  startedAt: string;
  durationSec: number;
  minBpm: number;
  maxBpm: number;
  toleranceMs: number;
  hitRate: number;
  meanOffsetMs: number | null;
  stdDevMs: number | null;
  totalBeats: number;
  hits: number;
  missedBeats: number;
  bySubdivision: SubdivisionStats[];
  byBpmBucket: BpmBucketStats[];
  audibleStats?: AudibilityComparison | null;
  beats: BeatResult[];
}

export interface SessionSummary {
  id: number;
  startedAt: string;
  durationSec: number;
  minBpm: number;
  maxBpm: number;
  toleranceMs: number;
  hitRate: number;
  meanOffsetMs: number | null;
  stdDevMs: number | null;
  totalBeats: number;
  missedBeats: number;
}

export interface CalibrationResult {
  latencyMs: number;
  matchedTaps: number;
}

export interface SessionTrendPoint {
  sessionId: number;
  startedAt: string;
  hitRate: number;
  meanOffsetMs: number | null;
  stdDevMs: number | null;
  totalBeats: number;
}

export interface BeatPositionStats {
  beatInBar: number;
  stats: GroupTimingStats;
}

export interface BarDriftStats {
  earlyBars: GroupTimingStats;
  lateBars: GroupTimingStats;
}

export interface WeakSpotRecommendation {
  subdivision: Subdivision;
  minBpm: number;
  maxBpm: number;
  hitRate: number;
  meanOffsetMs: number | null;
  sampleCount: number;
  summary: string;
}

export interface HistoryAnalytics {
  sessionsAnalyzed: number;
  totalBeats: number;
  trend: SessionTrendPoint[];
  byBeatInBar: BeatPositionStats[];
  barDrift: BarDriftStats | null;
  audibleStats: AudibilityComparison | null;
  weakSpot: WeakSpotRecommendation | null;
}
