import type { BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@dobstudio/core";
import { ENGINE_PROTOCOL_VERSION } from "@dobstudio/core/studio";

export interface SmokeOptions {
  window: BrowserWindow;
  root: string;
  engineRoot: string;
  errors: string[];
}

/** Run isolated headless smoke checks against the live renderer, IPC bridge, and Python worker protocol. */
export async function runSmokeSuite({
  window,
  root,
  engineRoot,
  errors,
}: SmokeOptions): Promise<boolean> {
  const result = await window.webContents.executeJavaScript(`(async()=>{
    const delay=ms=>new Promise(r=>setTimeout(r,ms));
    for(let i=0;i<100&&!document.querySelector('[data-testid="studio-ready"]');i++)await delay(50);
    if(!window.dobstudio)throw Error('preload missing');
    if(!document.querySelector('[data-testid="studio-ready"]'))throw Error('renderer missing');
    for(const button of document.querySelectorAll('[data-route]')){button.click();await delay(70);}
    const p=await window.dobstudio.createProject('https://example.invalid/smoke.mp4');
    await window.dobstudio.saveCues(p.id,0,[{index:1,startMs:0,endMs:1000,text:'hello',translation:'你好'}]);
    const snapshot=await window.dobstudio.snapshot();
    if(snapshot.projects[0].revision!==1)throw Error('save not persisted');
    let refused=false;try{await window.dobstudio.submit(p.id,{kind:'dubbing',options:{referencePath:'',referenceText:'',referenceLanguage:'en',targetLanguage:'zh'}});}catch{refused=true;}
    if(!refused||(await window.dobstudio.snapshot()).jobs.length)throw Error('invalid request leaked job');
    const settings=(await window.dobstudio.snapshot()).settings;
    await window.dobstudio.saveSettings({...settings,xttsModelPath:'Z:/dobstudio-smoke-missing-model'});
    let preflightRejected=false;
    try{await window.dobstudio.submit(p.id,{kind:'dubbing',options:{engine:'xtts',referencePath:'ref.wav',referenceText:'',referenceLanguage:'en',targetLanguage:'en'}});}catch{preflightRejected=true;}
    if(!preflightRejected||(await window.dobstudio.snapshot()).jobs.length)throw Error('preflight failure leaked task');
    return {bridge:true,renderer:true,projectSave:true,validation:true,preflightRejected:true};
   })()`);

  const manifest = join(root, "worker-check.json");
  writeFileSync(
    manifest,
    JSON.stringify({
      version: ENGINE_PROTOCOL_VERSION,
      mediaPath: join(root, "source.mp4"),
      outputDir: join(root, "out"),
      referencePath: join(root, "ref.wav"),
      modelPath: join(root, "model"),
      ffmpeg: join(root, "ffmpeg.exe"),
      ffprobe: join(root, "ffprobe.exe"),
      device: "cpu",
      targetLanguage: "zh",
      referenceLanguage: "en",
      referenceText: "",
      cues: [
        {
          index: 1,
          startMs: 0,
          endMs: 1000,
          text: "hello",
          translation: "你好",
        },
      ],
    }),
  );

  const check = await run(
    process.env.DOBSTUDIO_PYTHON || "python",
    ["-m", "dobstudio_engine", "--check", "--manifest", manifest],
    {
      cwd: engineRoot,
      timeoutMs: 30000,
      env: { ...process.env, PYTHONUTF8: "1" },
    },
  );
  if (check.code !== 0 || JSON.parse(check.stdout).type !== "validated") {
    throw new Error("Packaged worker check failed: " + check.stderr);
  }
  result.workerProtocol = true;

  const ok = errors.length === 0;
  const report = { ok, ...result, errors };
  const destination =
    process.env.DOBSTUDIO_SMOKE_REPORT || join(root, "smoke-result.json");
  writeFileSync(destination, JSON.stringify(report, null, 2));

  await window.webContents.executeJavaScript(
    `document.querySelector('[data-route="projects"]').click()`,
  );
  await new Promise((resolve) => setTimeout(resolve, 150));
  writeFileSync(
    destination.replace(/\.json$/, ".png"),
    (await window.webContents.capturePage()).toPNG(),
  );
  console.log(JSON.stringify(report));
  return ok;
}
