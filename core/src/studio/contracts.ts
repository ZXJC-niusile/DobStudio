/**
 * Pure Studio domain contracts, defaults, validators, and IPC channel registry.
 *
 * Browser-safe by construction: imports only pure types and catalog constants,
 * never `node:*` or Node-only runtime modules.
 *
 * Import from `@dobstudio/core/studio/contracts` in browser/renderer code.
 */

import {
  APP_VERSION_LABEL,
  ASPECT_RATIOS,
  WHISPER_MODEL_IDS,
  isWhisperModel,
} from "../catalog.ts";
import type {
  AspectRatioOption,
  BilingualCue,
  Cue,
  ProviderConfig,
  WhisperModel,
} from "../types.ts";

export { APP_VERSION_LABEL, ASPECT_RATIOS, WHISPER_MODEL_IDS, isWhisperModel };
export type {
  AspectRatioOption,
  BilingualCue,
  Cue,
  ProviderConfig,
  WhisperModel,
};

export const JOB_STATUSES = [
  "queued",
  "running",
  "done",
  "failed",
  "cancelled",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const TTS_ENGINES = ["cosyvoice", "xtts"] as const;
export type TtsEngine = (typeof TTS_ENGINES)[number];

export const COMPUTE_DEVICES = ["cpu", "cuda"] as const;
export type ComputeDevice = (typeof COMPUTE_DEVICES)[number];

export const EXPORT_AUDIO_SOURCES = [
  "original",
  "dubbing",
  "dubbing-with-bgm",
] as const;
export type ExportAudioSource = (typeof EXPORT_AUDIO_SOURCES)[number];

export const PICKER_KINDS = ["media", "reference", "model", "python"] as const;
export type PickerKind = (typeof PICKER_KINDS)[number];

export const ENGINE_PROTOCOL_VERSION = 1 as const;

export const DUBBING_DEFAULTS = {
  engine: "cosyvoice" as TtsEngine,
  separateBgm: false,
  ducking: true,
  bgmVolume: 0.3,
} as const;

export const EXPORT_DEFAULTS = {
  audioSource: "original" as ExportAudioSource,
  burnSubtitles: true,
  aspectRatio: "original" as AspectRatioOption,
} as const;

export const STUDIO_CHANGED_CHANNEL = "studio:changed" as const;

export interface Project {
  id: string;
  name: string;
  source: string;
  revision: number;
  cues: BilingualCue[];
}

export interface Settings {
  python: string;
  modelPath: string;
  xttsModelPath?: string;
  defaultTtsEngine?: TtsEngine;
  device: ComputeDevice;
  provider?: ProviderConfig;
}

export interface SubtitleOptions {
  model: WhisperModel;
  sourceLang?: string;
  targetLang?: string;
}

export interface DubOptions {
  referencePath: string;
  referenceText: string;
  referenceLanguage: string;
  targetLanguage: string;
  engine?: TtsEngine;
  separateBgm?: boolean;
  ducking?: boolean;
  bgmVolume?: number;
}

export interface ExportVideoOptions {
  audioSource: ExportAudioSource;
  burnSubtitles?: boolean;
  aspectRatio?: AspectRatioOption;
}

export type TaskRequest =
  | { kind: "subtitles"; options: SubtitleOptions }
  | { kind: "dubbing"; options: DubOptions }
  | { kind: "export-video"; options: ExportVideoOptions };

export interface Job {
  id: string;
  projectId: string;
  kind: TaskRequest["kind"];
  status: JobStatus;
  stage: string;
  error?: string;
  result?: Record<string, unknown>;
}

export interface Snapshot {
  projects: Project[];
  jobs: Job[];
  settings: Settings;
}

export interface DesktopApi {
  snapshot(): Promise<Snapshot>;
  createProject(source: string): Promise<Project>;
  saveCues(
    id: string,
    revision: number,
    cues: BilingualCue[],
  ): Promise<Project>;
  importSrt(id: string, revision: number): Promise<Project | null>;
  exportSrt(id: string): Promise<string | null>;
  mediaUrl(id: string): Promise<string | null>;
  submit(id: string, request: TaskRequest): Promise<string>;
  cancel(id: string): Promise<void>;
  saveSettings(settings: Settings): Promise<void>;
  pick(kind: PickerKind): Promise<string | null>;
  reveal(path: string): Promise<void>;
  status(): Promise<{ name: string; present: boolean }[]>;
  install(model: WhisperModel): Promise<void>;
  onChange(callback: () => void): () => void;
}

export type DesktopCommand = keyof Omit<DesktopApi, "onChange">;

export const IPC_CHANNELS = {
  snapshot: "studio:snapshot",
  createProject: "studio:createProject",
  saveCues: "studio:saveCues",
  importSrt: "studio:importSrt",
  exportSrt: "studio:exportSrt",
  mediaUrl: "studio:mediaUrl",
  submit: "studio:submit",
  cancel: "studio:cancel",
  saveSettings: "studio:saveSettings",
  pick: "studio:pick",
  reveal: "studio:reveal",
  status: "studio:status",
  install: "studio:install",
} as const satisfies Record<DesktopCommand, `studio:${string}`>;

export const DEFAULT_SETTINGS: Settings = {
  python: "python",
  modelPath: "",
  xttsModelPath: "",
  defaultTtsEngine: DUBBING_DEFAULTS.engine,
  device: "cpu",
};

export function isOneOf<T extends string>(
  values: readonly T[],
  candidate: unknown,
): candidate is T {
  return typeof candidate === "string" && (values as readonly string[]).includes(candidate);
}

export function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function validateCues(value: unknown): asserts value is BilingualCue[] {
  if (!Array.isArray(value) || value.length > 100000)
    throw new Error("Invalid subtitle list");
  let end = 0;
  for (const [i, c] of value.entries()) {
    if (
      !c ||
      typeof c.text !== "string" ||
      (c.translation !== undefined && typeof c.translation !== "string") ||
      !Number.isFinite(c.startMs) ||
      !Number.isFinite(c.endMs) ||
      c.startMs < end ||
      c.endMs <= c.startMs ||
      c.index !== i + 1
    )
      throw new Error(
        `Subtitle ${i + 1}: use ordered, non-overlapping intervals and consecutive indices`,
      );
    end = c.endMs;
  }
}

export function validateSettings(s: Settings): void {
  if (
    !s ||
    typeof s.python !== "string" ||
    !s.python.trim() ||
    typeof s.modelPath !== "string" ||
    !isOneOf(COMPUTE_DEVICES, s.device)
  )
    throw new Error("Invalid runtime settings");
  if (s.xttsModelPath !== undefined && typeof s.xttsModelPath !== "string")
    throw new Error("Invalid XTTS model path");
  if (
    s.defaultTtsEngine !== undefined &&
    !isOneOf(TTS_ENGINES, s.defaultTtsEngine)
  )
    throw new Error("Invalid default TTS engine");
  if (
    s.provider &&
    (!s.provider.baseUrl || !s.provider.model || !s.provider.apiKey)
  )
    throw new Error("Provider needs URL, model and key");
}

export function validateTask(t: TaskRequest): void {
  if (!t || !t.options) throw new Error("Invalid task");
  if (t.kind === "subtitles") {
    if (!isWhisperModel(t.options.model)) throw new Error("Unknown ASR model");
  } else if (t.kind === "export-video") {
    if (!isOneOf(EXPORT_AUDIO_SOURCES, t.options.audioSource))
      throw new Error("Choose original audio or current dubbing");
    if (
      t.options.burnSubtitles !== undefined &&
      typeof t.options.burnSubtitles !== "boolean"
    )
      throw new Error("Invalid burnSubtitles option");
    if (
      t.options.aspectRatio !== undefined &&
      !isOneOf(ASPECT_RATIOS, t.options.aspectRatio)
    )
      throw new Error("Invalid aspectRatio option");
  } else if (t.kind === "dubbing") {
    for (const key of [
      "referencePath",
      "referenceText",
      "referenceLanguage",
      "targetLanguage",
    ] as const)
      if (typeof t.options[key] !== "string") throw new Error(`Invalid ${key}`);
    if (!t.options.referencePath || !t.options.targetLanguage)
      throw new Error("Reference WAV and target language are required");
    if (t.options.engine !== undefined && !isOneOf(TTS_ENGINES, t.options.engine))
      throw new Error("Invalid TTS engine");
    if (
      t.options.separateBgm !== undefined &&
      typeof t.options.separateBgm !== "boolean"
    )
      throw new Error("Invalid separateBgm option");
    if (
      t.options.ducking !== undefined &&
      typeof t.options.ducking !== "boolean"
    )
      throw new Error("Invalid ducking option");
    if (
      t.options.bgmVolume !== undefined &&
      (!Number.isFinite(t.options.bgmVolume) ||
        t.options.bgmVolume < 0 ||
        t.options.bgmVolume > 1)
    )
      throw new Error("Invalid bgmVolume option");
  } else throw new Error("Unknown task kind");
}

export function resolveDubbingConfig(settings: Settings, options: DubOptions): {
  engine: TtsEngine;
  modelPath: string;
} {
  const engine =
    options.engine ?? settings.defaultTtsEngine ?? DUBBING_DEFAULTS.engine;
  const modelPath = (
    engine === "xtts" ? settings.xttsModelPath : settings.modelPath
  )?.trim();
  if (!modelPath)
    throw new Error(
      `Choose a local ${engine === "xtts" ? "XTTS" : "CosyVoice"} model in settings`,
    );
  return { engine, modelPath };
}
