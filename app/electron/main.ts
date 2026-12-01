import { app, BrowserWindow, dialog } from "electron";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Sidecar } from "@dobstudio/core";
import {
  Jobs,
  Repository,
  STUDIO_CHANGED_CHANNEL,
  createExecutor,
} from "@dobstudio/core/studio";
import { registerStudioIpc } from "./ipc.js";
import { runSmokeSuite } from "./smoke.js";

const here = dirname(fileURLToPath(import.meta.url));
const smoke = process.argv.includes("--smoke");

app.setName("DobStudio");
if (smoke) {
  app.setPath("userData", mkdtempSync(join(tmpdir(), "dobstudio-smoke-")));
}

let window: BrowserWindow | undefined;
let repository: Repository;
let jobs: Jobs;
let closing = false;

function notify(): void {
  if (window && !window.isDestroyed()) {
    window.webContents.send(STUDIO_CHANGED_CHANNEL);
  }
}

app
  .whenReady()
  .then(async () => {
    const root = app.getPath("userData");
    const sidecar = new Sidecar({ binDir: join(root, "runtime") });
    repository = new Repository(join(root, "studio.sqlite"));
    const engineRoot = app.isPackaged
      ? join(process.resourcesPath, "engine")
      : resolve(here, "../../engine");
    jobs = new Jobs(
      repository,
      createExecutor(root, engineRoot, sidecar),
      notify,
    );

    registerStudioIpc({
      getWindow: () => window,
      repository,
      jobs,
      sidecar,
      engineRoot,
      notify,
    });

    window = new BrowserWindow({
      width: 1440,
      height: 930,
      minWidth: 1080,
      minHeight: 720,
      backgroundColor: "#0a0b12",
      show: !smoke,
      webPreferences: {
        preload: join(here, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !smoke,
      },
    });

    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (e) => e.preventDefault());
    window.webContents.on("will-prevent-unload", (event) => {
      const choice = dialog.showMessageBoxSync(window!, {
        type: "question",
        buttons: ["继续编辑", "放弃修改并关闭"],
        defaultId: 0,
        cancelId: 0,
        message: "字幕尚未保存",
      });
      if (choice === 1) event.preventDefault();
    });

    const errors: string[] = [];
    window.webContents.on("preload-error", (_e, _path, error) =>
      errors.push(error.message),
    );
    window.webContents.on("console-message", (event) => {
      if (event.level === "error") errors.push(event.message);
    });

    await window.loadFile(join(here, "../dist/index.html"));

    if (smoke) {
      try {
        const ok = await runSmokeSuite({ window, root, engineRoot, errors });
        process.exitCode = ok ? 0 : 1;
      } catch (error) {
        console.error(error);
        process.exitCode = 1;
      }
      app.quit();
    }
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });

app.on("window-all-closed", () => app.quit());

app.on("before-quit", (event) => {
  if (closing) return;
  event.preventDefault();
  if (window && !window.isDestroyed()) {
    window.close();
    return;
  }
  closing = true;
  void (async () => {
    await jobs?.close();
    repository?.close();
    app.exit(process.exitCode ? Number(process.exitCode) : 0);
  })();
});
