/**
 * TypeScript ↔ Python `dobstudio_engine` CLI boundary.
 *
 * Single owner for preflight checks, manifest construction, worker spawning,
 * and versioned JSONL event parsing. Keeps protocol details out of task
 * orchestration and out of Electron IPC handlers.
 */

import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "../llm.ts";
import { run } from "../proc.ts";
import {
  DUBBING_DEFAULTS,
  ENGINE_PROTOCOL_VERSION,
  resolveDubbingConfig,
  type BilingualCue,
  type ComputeDevice,
  type DubOptions,
  type Project,
  type Settings,
  type TtsEngine,
} from "./contracts.ts";

export interface EngineManifest {
  version: typeof ENGINE_PROTOCOL_VERSION;
  mediaPath: string;
  outputDir: string;
  referencePath: string;
  referenceText: string;
  referenceLanguage: string;
  targetLanguage: string;
  engine: TtsEngine;
  separateBgm: boolean;
  ducking: boolean;
  bgmVolume: number;
  modelPath: string;
  device: ComputeDevice;
  ffmpeg: string;
  ffprobe: string;
  cues: BilingualCue[];
}

export type EngineEvent =
  | { version: typeof ENGINE_PROTOCOL_VERSION; type: "ready"; engine?: string }
  | { version: typeof ENGINE_PROTOCOL_VERSION; type: "stage"; stage: string }
  | {
      version: typeof ENGINE_PROTOCOL_VERSION;
      type: "result";
      result: Record<string, unknown>;
    }
  | { version: typeof ENGINE_PROTOCOL_VERSION; type: "error"; message: string };

function pythonEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONUTF8: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    ...extra,
  };
}

export function buildEngineManifest(input: {
  project: Project;
  settings: Settings;
  options: DubOptions;
  outputDir: string;
  ffmpeg: string;
  ffprobe: string;
}): EngineManifest {
  const { engine, modelPath } = resolveDubbingConfig(
    input.settings,
    input.options,
  );
  return {
    version: ENGINE_PROTOCOL_VERSION,
    mediaPath: input.project.source,
    outputDir: input.outputDir,
    referencePath: input.options.referencePath,
    referenceText: input.options.referenceText,
    referenceLanguage: input.options.referenceLanguage,
    targetLanguage: input.options.targetLanguage,
    engine,
    separateBgm: input.options.separateBgm ?? DUBBING_DEFAULTS.separateBgm,
    ducking: input.options.ducking ?? DUBBING_DEFAULTS.ducking,
    bgmVolume: input.options.bgmVolume ?? DUBBING_DEFAULTS.bgmVolume,
    modelPath,
    device: input.settings.device,
    ffmpeg: input.ffmpeg,
    ffprobe: input.ffprobe,
    cues: input.project.cues,
  };
}

/** Parse one stdout line from `dobstudio_engine`; returns undefined for non-protocol diagnostics. */
export function parseEngineEvent(line: string): EngineEvent | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isRecord(raw) || raw.version !== ENGINE_PROTOCOL_VERSION) {
    return undefined;
  }
  if (raw.type === "ready") {
    return {
      version: ENGINE_PROTOCOL_VERSION,
      type: "ready",
      engine: typeof raw.engine === "string" ? raw.engine : undefined,
    };
  }
  if (raw.type === "stage" && typeof raw.stage === "string") {
    return {
      version: ENGINE_PROTOCOL_VERSION,
      type: "stage",
      stage: raw.stage,
    };
  }
  if (raw.type === "result" && isRecord(raw.result)) {
    return {
      version: ENGINE_PROTOCOL_VERSION,
      type: "result",
      result: raw.result,
    };
  }
  if (raw.type === "error") {
    return {
      version: ENGINE_PROTOCOL_VERSION,
      type: "error",
      message: String(raw.message ?? "Unknown worker error"),
    };
  }
  return undefined;
}

/** Check the configured interpreter before admitting a model task. No weights are loaded. */
export async function checkDubbingRuntime(
  settings: Settings,
  options: DubOptions,
  engineRoot: string,
): Promise<void> {
  const { engine, modelPath } = resolveDubbingConfig(settings, options);
  const args = [
    "-m",
    "dobstudio_engine",
    "--preflight",
    "--engine",
    engine,
    "--model-path",
    modelPath,
  ];
  if (options.separateBgm) args.push("--separate-bgm");
  const check = await run(settings.python, args, {
    cwd: engineRoot,
    timeoutMs: 30000,
    env: pythonEnv(),
  });
  const parsed = parseEngineEvent(check.stdout);
  if (check.code !== 0 || check.timedOut || parsed?.type !== "ready") {
    const message =
      parsed?.type === "error"
        ? parsed.message
        : check.stderr.slice(-2000) || "Python runtime check failed";
    throw new Error(message);
  }
}

/** Execute one isolated dubbing manifest via `python -m dobstudio_engine`. */
export async function runDubbingWorker(
  manifest: EngineManifest,
  options: {
    python: string;
    engineRoot: string;
    signal: AbortSignal;
    onStage: (stage: string) => void;
  },
): Promise<Record<string, unknown>> {
  const manifestPath = join(manifest.outputDir, "manifest.json");
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

  let result: Record<string, unknown> | undefined;
  let error: string | undefined;

  const execution = await run(
    options.python,
    ["-m", "dobstudio_engine", "--manifest", manifestPath],
    {
      cwd: options.engineRoot,
      signal: options.signal,
      timeoutMs: 24 * 3600 * 1000,
      env: pythonEnv({ PYTHONUNBUFFERED: "1" }),
      onStdoutLine: (line) => {
        const event = parseEngineEvent(line);
        if (!event) return;
        if (event.type === "stage") options.onStage(event.stage);
        else if (event.type === "result") result = event.result;
        else if (event.type === "error") error = event.message;
      },
    },
  );

  options.signal.throwIfAborted();
  if (execution.code !== 0 || execution.timedOut || !result) {
    throw new Error(
      error ||
        execution.stderr.slice(-2000) ||
        "Inference worker did not return a result",
    );
  }
  if (typeof result.videoPath !== "string" || !existsSync(result.videoPath)) {
    throw new Error("Inference worker returned a missing video");
  }
  return result;
}
