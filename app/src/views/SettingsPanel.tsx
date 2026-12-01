import { useEffect, useState } from "react";
import {
  DUBBING_DEFAULTS,
  type ComputeDevice,
  type Settings,
  type TtsEngine,
} from "@dobstudio/core/studio/contracts";
import {
  PROVIDER_PRESETS,
  configFromPreset,
  presetById,
} from "@dobstudio/core/catalog";
import { api, type Act } from "../bridge";

export function SettingsPanel({
  settings,
  act,
}: {
  settings: Settings;
  act: Act;
}) {
  const [draft, setDraft] = useState(settings);
  const [status, setStatus] = useState<{ name: string; present: boolean }[]>(
    [],
  );
  const [installing, setInstalling] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void api.status().then(setStatus);
  }, []);

  const provider = draft.provider || {
    id: "default",
    name: "翻译服务",
    baseUrl: "",
    apiKey: "",
    model: "",
  };

  return (
    <div className="split">
      <div className="panel">
        <h2>推理与语音引擎设置</h2>

        <label>
          默认克隆引擎
          <select
            value={draft.defaultTtsEngine || DUBBING_DEFAULTS.engine}
            onChange={(e) => {
              setSaved(false);
              setDraft({
                ...draft,
                defaultTtsEngine: e.target.value as TtsEngine,
              });
            }}
          >
            <option value="cosyvoice">CosyVoice (高保真克隆)</option>
            <option value="xtts">XTTS (轻量跨语言克隆)</option>
          </select>
        </label>

        <label>
          Python 解释器
          <div className="inline">
            <input
              value={draft.python}
              onChange={(e) => {
                setSaved(false);
                setDraft({ ...draft, python: e.target.value });
              }}
            />
            <button
              onClick={() =>
                void act(async () => {
                  const p = await api.pick("python");
                  if (p) {
                    setSaved(false);
                    setDraft({ ...draft, python: p });
                  }
                })
              }
            >
              选择
            </button>
          </div>
        </label>

        <label>
          CosyVoice 模型目录
          <div className="inline">
            <input
              value={draft.modelPath}
              placeholder="本地 CosyVoice 模型目录"
              onChange={(e) => {
                setSaved(false);
                setDraft({ ...draft, modelPath: e.target.value });
              }}
            />
            <button
              onClick={() =>
                void act(async () => {
                  const p = await api.pick("model");
                  if (p) {
                    setSaved(false);
                    setDraft({ ...draft, modelPath: p });
                  }
                })
              }
            >
              选择
            </button>
          </div>
        </label>

        <label>
          XTTS 模型路径
          <div className="inline">
            <input
              value={draft.xttsModelPath || ""}
              placeholder="本地 XTTS 模型路径或检查点目录 (可选)"
              onChange={(e) => {
                setSaved(false);
                setDraft({ ...draft, xttsModelPath: e.target.value });
              }}
            />
            <button
              onClick={() =>
                void act(async () => {
                  const p = await api.pick("model");
                  if (p) {
                    setSaved(false);
                    setDraft({ ...draft, xttsModelPath: p });
                  }
                })
              }
            >
              选择
            </button>
          </div>
        </label>

        <label>
          推理设备
          <select
            value={draft.device}
            onChange={(e) => {
              setSaved(false);
              setDraft({
                ...draft,
                device: e.target.value as ComputeDevice,
              });
            }}
          >
            <option value="cpu">CPU (免独显 / 兼容性好)</option>
            <option value="cuda">CUDA (NVIDIA GPU 硬件加速)</option>
          </select>
        </label>

        <h3>兼容 OpenAI 的翻译服务</h3>
        {(() => {
          const matchedPreset = PROVIDER_PRESETS.find(
            (p) => p.baseUrl === provider.baseUrl,
          );
          return (
            <>
              <label>
                选择预设服务商 (一键填入)
                <select
                  value={matchedPreset?.id || ""}
                  onChange={(e) => {
                    const preset = presetById(e.target.value);
                    if (preset) {
                      setSaved(false);
                      setDraft({
                        ...draft,
                        provider: configFromPreset(
                          preset,
                          provider.apiKey || "",
                        ),
                      });
                    }
                  }}
                >
                  <option value="">自定义配置 (Custom Provider)</option>
                  {PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.defaultModel ? `· ${p.defaultModel}` : ""}
                    </option>
                  ))}
                </select>
              </label>

              {matchedPreset && (
                <div className="notice preset-notice">
                  <span>
                    <b>{matchedPreset.name} 预设</b>
                  </span>
                  {matchedPreset.keyUrl && (
                    <span className="preset-key-url">
                      获取 Key: <code>{matchedPreset.keyUrl}</code>
                    </span>
                  )}
                  {matchedPreset.notes && (
                    <div className="preset-notes">{matchedPreset.notes}</div>
                  )}
                </div>
              )}
            </>
          );
        })()}

        {(["baseUrl", "model", "apiKey"] as const).map((key) => (
          <label key={key}>
            {key}
            <input
              type={key === "apiKey" ? "password" : "text"}
              value={provider[key]}
              onChange={(e) => {
                setSaved(false);
                setDraft({
                  ...draft,
                  provider: { ...provider, [key]: e.target.value },
                });
              }}
            />
          </label>
        ))}

        <div className="inline">
          <button
            className="primary"
            onClick={() =>
              void act(async () => {
                await api.saveSettings(draft);
                setSaved(true);
              })
            }
          >
            保存设置
          </button>
          {saved && <small className="success">已保存</small>}
          <button
            onClick={() => {
              setSaved(false);
              setDraft({ ...draft, provider: undefined });
            }}
          >
            清除翻译配置
          </button>
        </div>

        <p className="muted">
          设置保存在当前用户的 DobStudio 工作目录。
        </p>
      </div>

      <div className="panel">
        <h2>字幕运行环境</h2>
        <p className="muted">
          字幕功能使用 FFmpeg、whisper.cpp 与 yt-dlp，无需加载 PyTorch。
        </p>
        {status.map((s) => (
          <div className="runtime-row" key={s.name}>
            <b>{s.name}</b>
            <span className={s.present ? "success" : "muted"}>
              {s.present ? "已就绪" : "未安装"}
            </span>
          </div>
        ))}
        <button
          disabled={installing}
          onClick={() =>
            void act(async () => {
              setInstalling(true);
              try {
                await api.install("base");
                setStatus(await api.status());
              } finally {
                setInstalling(false);
              }
            })
          }
        >
          {installing ? "正在安装，请稍候…" : "安装字幕工具与 base 模型"}
        </button>
      </div>
    </div>
  );
}
