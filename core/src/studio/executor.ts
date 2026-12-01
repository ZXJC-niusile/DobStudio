import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderAss } from "../ass.ts";
import { exportVideo } from "../clips.ts";
import { runPipeline } from "../pipeline.ts";
import type { Sidecar } from "../sidecar.ts";
import { reindex } from "../srt.ts";
import {
  EXPORT_DEFAULTS,
  type DubOptions,
  type ExportVideoOptions,
  type SubtitleOptions,
} from "./contracts.ts";
import { buildEngineManifest, runDubbingWorker } from "./engineClient.ts";
import type { Executor, TaskContext, TaskResult } from "./jobs.ts";

async function executeExportVideo(
  out: string,
  sidecar: Sidecar,
  context: TaskContext,
  options: ExportVideoOptions,
): Promise<TaskResult> {
  const { project, inputVideo, signal, progress } = context;
  if (!inputVideo || !existsSync(inputVideo)) {
    throw new Error("Download or import the source video before export");
  }
  const burn = options.burnSubtitles ?? EXPORT_DEFAULTS.burnSubtitles;
  const aspectRatio = options.aspectRatio ?? EXPORT_DEFAULTS.aspectRatio;

  let assPath: string | undefined;
  if (burn) {
    progress("writing-subtitles");
    assPath = join(out, "subtitles.ass");
    await writeFile(assPath, renderAss(project.cues), "utf8");
    progress("burning-subtitles");
  } else {
    progress("exporting-video");
  }

  const videoPath = await exportVideo(sidecar, {
    inputPath: inputVideo,
    outputPath: join(out, burn ? "subtitled.mp4" : "exported.mp4"),
    subtitlePath: assPath,
    aspectRatio,
    signal,
  });
  if (!existsSync(videoPath)) {
    throw new Error("FFmpeg returned no exported video");
  }

  return {
    artifacts: {
      videoPath,
      ...(assPath ? { assPath } : {}),
      audioSource: options.audioSource,
      burnSubtitles: burn,
      aspectRatio,
    },
  };
}

async function executeSubtitles(
  out: string,
  sidecar: Sidecar,
  context: TaskContext,
  options: SubtitleOptions,
): Promise<TaskResult> {
  const { project, settings, signal, progress } = context;
  const result = await runPipeline(
    {
      url: project.source,
      download: {
        quality: "best",
        container: "mp4",
        writeSubs: true,
        subLangs: [options.sourceLang || "en"],
        outputDir: out,
      },
      transcribe: {
        model: options.model,
        lang: options.sourceLang,
      },
      sourceLang: options.sourceLang,
      targetLang: options.targetLang,
      provider: settings.provider,
      render: { srt: true, ass: true, splitLongLines: false },
      resume: false,
    },
    {
      sidecar,
      signal,
      onEvent: (e) => {
        if (e.type === "stage") progress(e.stage);
      },
    },
  );
  return {
    artifacts: {
      srtPath: result.bilingualSrtPath,
      assPath: result.bilingualAssPath,
    },
    cues: reindex(result.cues),
    source: result.mediaPath,
  };
}

async function executeDubbing(
  out: string,
  engineRoot: string,
  sidecar: Sidecar,
  context: TaskContext,
  options: DubOptions,
): Promise<TaskResult> {
  const { project, settings, signal, progress } = context;
  const ffmpeg = await sidecar.ensureBinary("ffmpeg");
  signal.throwIfAborted();
  const ffprobe = await sidecar.ensureBinary("ffprobe");
  signal.throwIfAborted();

  const manifest = buildEngineManifest({
    project,
    settings,
    options,
    outputDir: out,
    ffmpeg,
    ffprobe,
  });
  const artifacts = await runDubbingWorker(manifest, {
    python: settings.python,
    engineRoot,
    signal,
    onStage: progress,
  });
  return { artifacts };
}

export function createExecutor(
  root: string,
  engineRoot: string,
  sidecar: Sidecar,
): Executor {
  return async (context) => {
    const out = join(root, "tasks", context.jobId);
    await mkdir(out, { recursive: true });
    context.signal.throwIfAborted();

    switch (context.request.kind) {
      case "export-video":
        return executeExportVideo(
          out,
          sidecar,
          context,
          context.request.options,
        );
      case "subtitles":
        return executeSubtitles(out, sidecar, context, context.request.options);
      case "dubbing":
        return executeDubbing(
          out,
          engineRoot,
          sidecar,
          context,
          context.request.options,
        );
    }
  };
}
