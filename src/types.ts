export type Subdivision = "1/4" | "1/8" | "1/8T" | "1/16" | "1/16T" | "1/32" | "1/32T";

export const ALL_SUBDIVISIONS: Subdivision[] = [
  "1/4",
  "1/8",
  "1/8T",
  "1/16",
  "1/16T",
  "1/32",
  "1/32T",
];

export type GapClickMode = "off" | "twoOnTwoOff" | "threeOnOneOff" | "random";
export type TrainingMode = "randomBlocks" | "pyramid" | "practice" | "adaptive" | "tempoRamp";
export type AdaptiveStrategy = "speedTrainer" | "sweetSpot";
export type ClickTimbre = "sine" | "woodblock" | "rimshot" | "hiHat";

export function isExamMode(mode: TrainingMode): boolean {
  return mode === "randomBlocks" || mode === "pyramid";
}

export function isLiveContinuousMode(mode: TrainingMode): boolean {
  return mode === "practice" || mode === "adaptive" || mode === "tempoRamp";
}

export function trainingModeLabel(mode: TrainingMode): string {
  switch (mode) {
    case "randomBlocks":
      return "Экзамен";
    case "pyramid":
      return "Пирамида";
    case "practice":
      return "Практика";
    case "adaptive":
      return "Адаптив";
    case "tempoRamp":
      return "Рамп";
  }
}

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
  beatUnit: number;
  activeClickBeats: number[];
  minActiveBars: number;
  maxActiveBars: number;
  noiseFloorDb: number;
  detectorSensitivity: number;
  gapClick: GapClickMode;
  trainingMode: TrainingMode;
  pyramidBarsPerStep: number;
  clickTimbre: ClickTimbre;
  startBpm?: number;
  adaptiveStepBpm: number;
  adaptiveEvalBars: number;
  adaptiveDownThreshold: number;
  adaptiveUpThreshold: number;
  showLiveFeedback: boolean;
  rampEndBpm?: number;
  rampStepBpm: number;
  rampEveryBars: number;
  adaptiveStrategy: AdaptiveStrategy;
  clickSubdivisions: boolean;
  scoreSubdivisions: boolean;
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
  pendingBpm?: number | null;
  subdivision: Subdivision;
  nextSubdivision: Subdivision | null;
  elapsedMs: number;
  totalMs: number;
  trainingMode: TrainingMode;
}

export interface LiveSubHit {
  subIndex: number;
  deltaMs: number | null;
  isHit: boolean;
  isMissed: boolean;
}

export interface LiveFeedbackPayload {
  blockIndex: number;
  barIndex: number;
  beatInBar: number;
  deltaMs: number | null;
  isHit: boolean;
  isMissed: boolean;
  bpm: number;
  toleranceMs: number;
  rollingHitRate: number;
  rollingMeanOffsetMs: number | null;
  rollingCount: number;
  adaptiveStatus: string | null;
  pendingBpm: number | null;
  subHits?: LiveSubHit[] | null;
}

export interface BeatResult {
  blockIndex: number;
  barIndex: number;
  beatInBar: number;
  subIndex?: number;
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
  trainingMode: TrainingMode;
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
  trainingMode: TrainingMode;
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

export interface LoopbackCalibrationResult {
  latencyMs: number;
  jitterMs: number;
  matchedPulses: number;
  totalPulses: number;
  snrDb: number;
}

export interface TunerHitPayload {
  beatNum: number;
  deltaMs: number | null;
  rawDeltaMs: number | null;
  rollingMeanMs: number | null;
  jitterMs: number | null;
  matchedCount: number;
  isMissed: boolean;
  currentLatencyMs: number;
}

export interface StreamEndpointDiag {
  deviceName: string;
  sampleRate: number;
  channels: number;
  sampleFormat: string;
  requestedBufferFrames: number | null;
  fallbackToDefault: boolean;
  firstChunkFrames: number;
  steadyChunkFrames: number;
  minChunkFrames: number;
  maxChunkFrames: number;
  steadyBufferMs: number;
  callbacksObserved: number;
}

export interface AudioStreamDiagnostics {
  hostName: string;
  context: string;
  recordedAt: string;
  input: StreamEndpointDiag;
  output: StreamEndpointDiag;
  streamOffsetMs: number;
  cpalPlaybackDeltaMs: number | null;
  inputCaptureLagMs: number | null;
  appliedLatencyMs: number;
  effectiveLatencyMs: number;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  notes: string;
  canAutoInstall: boolean;
}

export interface UpdateProgressPayload {
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface SessionTrendPoint {
  sessionId: number;
  startedAt: string;
  trainingMode: TrainingMode;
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

export interface PracticeVsExamComparison {
  practice: GroupTimingStats;
  exam: GroupTimingStats;
  practiceSessions: number;
  examSessions: number;
}

export interface HistoryAnalytics {
  sessionsAnalyzed: number;
  totalBeats: number;
  trend: SessionTrendPoint[];
  byBeatInBar: BeatPositionStats[];
  barDrift: BarDriftStats | null;
  audibleStats: AudibilityComparison | null;
  weakSpot: WeakSpotRecommendation | null;
  practiceVsExam: PracticeVsExamComparison | null;
  hasSubdivisionData?: boolean;
}

export type TrophyRarity = "common" | "rare" | "epic" | "legendary";

export interface Trophy {
  id: string;
  title: string;
  memeTag: string;
  description: string;
  rarity: TrophyRarity;
  unlocked: boolean;
  progress: number;
  progressText: string;
}

export interface DayActivity {
  dateYmd: string;
  examCount: number;
  isToday: boolean;
}

export interface ExamStreakInfo {
  currentStreakDays: number;
  bestStreakDays: number;
  practicedToday: boolean;
  examSessionsCount: number;
  examTotalHits: number;
  last14Days: DayActivity[];
}

export interface GamificationSummary {
  streak: ExamStreakInfo;
  trophies: Trophy[];
  unlockedCount: number;
  totalCount: number;
}
