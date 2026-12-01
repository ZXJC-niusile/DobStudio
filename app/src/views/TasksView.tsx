import type { Job, JobStatus, Project } from "@dobstudio/core/studio/contracts";
import { outputArtifacts } from "../artifacts";
import { api, type Act } from "../bridge";
import { Icon } from "../visuals";

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: "排队中",
  running: "运行中",
  done: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const KIND_LABELS: Record<Job["kind"], string> = {
  dubbing: "配音",
  "export-video": "字幕成片",
  subtitles: "字幕",
};

export function TasksView({
  jobs,
  projects,
  activeCount,
  act,
}: {
  jobs: Job[];
  projects: Project[];
  activeCount: number;
  act: Act;
}) {
  return (
    <div className="panel task-panel">
      <div className="task-heading">
        <div>
          <h2>创作进程</h2>
          <p className="muted">从每一次开始，到每一份成片。</p>
        </div>
        <span className="badge">{activeCount} 项进行中</span>
      </div>
      {jobs.map((j) => (
        <div className="job" key={j.id}>
          <span className={`job-icon ${j.status}`}>
            <Icon
              name={
                j.kind === "dubbing"
                  ? "wave"
                  : j.kind === "export-video"
                    ? "film"
                    : "captions"
              }
            />
          </span>
          <div>
            <b>
              {projects.find((p) => p.id === j.projectId)?.name} /{" "}
              {KIND_LABELS[j.kind]}
            </b>
            <small>{j.stage}</small>
            {j.error && <p className="error-text">{j.error}</p>}
            <div className="inline">
              {outputArtifacts(j.result).map((artifact) => (
                <button
                  key={artifact.key}
                  onClick={() => void act(() => api.reveal(artifact.path))}
                >
                  {artifact.label}
                  <Icon name="arrow" size={14} />
                </button>
              ))}
            </div>
          </div>
          <span className={`badge ${j.status}`}>{STATUS_LABELS[j.status]}</span>
          {(j.status === "queued" || j.status === "running") && (
            <button onClick={() => void act(() => api.cancel(j.id))}>
              取消
            </button>
          )}
        </div>
      ))}
      {!jobs.length && (
        <div className="library-empty">
          <div className="empty-glyph">
            <Icon name="layers" size={28} />
          </div>
          <h3>目前没有进行中的任务。</h3>
          <p>提交字幕或配音任务后，在这里查看进度与输出。</p>
        </div>
      )}
    </div>
  );
}
