import { type BrowserWindow, dialog, ipcMain, shell } from "electron";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  BINARY_NAMES,
  parseSrt,
  reindex,
  serializeSrt,
  toFlatBilingual,
  type Sidecar,
} from "@dobstudio/core";
import {
  IPC_CHANNELS,
  PICKER_KINDS,
  checkDubbingRuntime,
  isOneOf,
  isWhisperModel,
  validateTask,
  type DesktopApi,
  type DesktopCommand,
  type Jobs,
  type Repository,
} from "@dobstudio/core/studio";

export interface StudioIpcDeps {
  getWindow: () => BrowserWindow | undefined;
  repository: Repository;
  jobs: Jobs;
  sidecar: Sidecar;
  engineRoot: string;
  notify: () => void;
}

/** Register all sender-verified Studio IPC handlers on `ipcMain`. */
export function registerStudioIpc(deps: StudioIpcDeps): void {
  const { getWindow, repository, jobs, sidecar, engineRoot, notify } = deps;
  let installing = false;

  function register<K extends DesktopCommand>(
    name: K,
    handler: DesktopApi[K],
  ): void {
    ipcMain.handle(IPC_CHANNELS[name], (event, ...args) => {
      const win = getWindow();
      if (
        !win ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame
      ) {
        throw new Error("Untrusted sender");
      }
      return (handler as (...args: unknown[]) => unknown)(...args);
    });
  }

  register("snapshot", async () => ({
    projects: repository.projects(),
    jobs: repository.jobs(),
    settings: repository.settings(),
  }));

  register("createProject", async (source) => {
    if (typeof source !== "string") {
      throw new Error("Choose a file or enter a URL");
    }
    const trimmed = source.trim();
    if (!trimmed) throw new Error("Choose a file or enter a URL");
    if (!existsSync(trimmed) && !/^https?:\/\//i.test(trimmed)) {
      throw new Error("Media file does not exist");
    }
    const project = repository.create(trimmed);
    notify();
    return project;
  });

  register("saveCues", async (id, revision, cues) =>
    jobs.save(id, revision, cues),
  );

  register("importSrt", async (id, revision) => {
    const pick = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: [{ name: "Subtitles", extensions: ["srt"] }],
    });
    const path = pick.filePaths[0];
    if (!path) return null;
    return jobs.save(
      id,
      revision,
      reindex(parseSrt(await readFile(path, "utf8"))),
    );
  });

  register("mediaUrl", async (id) => {
    const source = repository.project(id).source;
    return existsSync(source) ? pathToFileURL(source).href : null;
  });

  register("exportSrt", async (id) => {
    const project = repository.project(id);
    const pick = await dialog.showSaveDialog({
      defaultPath: `${project.name}.srt`,
      filters: [{ name: "Subtitles", extensions: ["srt"] }],
    });
    if (!pick.filePath) return null;
    await writeFile(
      pick.filePath,
      serializeSrt(toFlatBilingual(project.cues)),
      "utf8",
    );
    return pick.filePath;
  });

  register("submit", async (id, request) => {
    if (installing) throw new Error("Wait for runtime installation to finish");
    validateTask(request);
    if (request.kind === "dubbing") {
      const settings = repository.settings();
      const revision = repository.project(id).revision;
      await checkDubbingRuntime(settings, request.options, engineRoot);
      if (
        installing ||
        revision !== repository.project(id).revision ||
        JSON.stringify(settings) !== JSON.stringify(repository.settings())
      ) {
        throw new Error(
          "Project or settings changed during runtime check; submit again",
        );
      }
    }
    return jobs.submit(id, request);
  });

  register("cancel", async (id) => jobs.cancel(id));

  register("saveSettings", async (settings) => {
    repository.saveSettings(settings);
    notify();
  });

  register("pick", async (kind) => {
    if (!isOneOf(PICKER_KINDS, kind)) throw new Error("Unknown picker");
    const pick = await dialog.showOpenDialog({
      properties: kind === "model" ? ["openDirectory"] : ["openFile"],
      filters:
        kind === "reference"
          ? [{ name: "PCM WAV", extensions: ["wav"] }]
          : undefined,
    });
    return pick.filePaths[0] ?? null;
  });

  register("reveal", async (path) => {
    if (typeof path !== "string" || !existsSync(path)) {
      throw new Error("Output not found");
    }
    shell.showItemInFolder(path);
  });

  register("status", async () => sidecar.status());

  register("install", async (model) => {
    if (installing) {
      throw new Error("Runtime installation already in progress");
    }
    if (
      repository
        .jobs()
        .some((j) => j.status === "running" || j.status === "queued")
    ) {
      throw new Error(
        "Finish or cancel tasks before installing runtime tools",
      );
    }
    if (!isWhisperModel(model)) throw new Error("Unknown model");
    installing = true;
    try {
      for (const binary of BINARY_NAMES) {
        await sidecar.ensureBinary(binary);
      }
      await sidecar.ensureModel(model);
    } finally {
      installing = false;
      notify();
    }
  });
}
