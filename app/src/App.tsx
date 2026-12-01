import { useCallback, useEffect, useRef } from "react";
import { APP_VERSION_LABEL } from "@dobstudio/core/studio/contracts";
import { api, Empty } from "./bridge";
import {
  readEditingPosition,
  rememberEditingPosition,
} from "./editingPosition";
import { ROUTES, routeLabel } from "./routes";
import { useStudioSession } from "./useStudioSession";
import { DubbingPanel } from "./views/DubbingPanel";
import { ImportLinkDialog } from "./views/ImportLinkDialog";
import { ProjectsView } from "./views/ProjectsView";
import { SettingsPanel } from "./views/SettingsPanel";
import { SubtitlePanel } from "./views/SubtitlePanel";
import { TasksView } from "./views/TasksView";
import { Icon, StudioMark } from "./visuals";

export function App() {
  const {
    snapshot,
    route,
    setRoute,
    selected,
    setSelected,
    dirty,
    setDirty,
    error,
    setError,
    message,
    leave,
    act,
    project,
    busy,
    activeCount,
    createProject,
    submitTask,
  } = useStudioSession();

  const linkDialog = useRef<HTMLDialogElement>(null);

  const openProjectSearch = useCallback(() => {
    leave(() => {
      setRoute("projects");
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>("[data-project-search]")
          ?.focus(),
      );
    });
  }, [leave, setRoute]);

  const importMedia = useCallback(() => {
    if (dirty && !window.confirm("字幕尚未保存，确定放弃修改并新建项目？")) {
      return;
    }
    void act(async () => {
      const path = await api.pick("media");
      if (path) await createProject(path);
    });
  }, [act, createProject, dirty]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openProjectSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openProjectSearch]);

  if (!snapshot) {
    return (
      <div className="loading">
        <b>DobStudio</b>
        <p>{error || "正在打开工作空间…"}</p>
      </div>
    );
  }

  const currentLabel = routeLabel(route);

  return (
    <div className="shell" data-testid="studio-ready">
      <aside className="sidebar">
        <div className="brand">
          <span className="brandmark">
            <StudioMark />
          </span>
          <div>
            DobStudio<small>个人创作空间</small>
          </div>
        </div>
        <button className="sidebar-create" onClick={importMedia}>
          <Icon name="plus" />
          新建项目<span>＋</span>
        </button>
        <div className="nav-title">工作空间</div>
        <nav aria-label="主导航">
          {ROUTES.map((item) => (
            <button
              key={item.id}
              data-route={item.id}
              aria-label={item.label}
              aria-current={route === item.id ? "page" : undefined}
              className={route === item.id ? "active" : ""}
              onClick={() => leave(() => setRoute(item.id))}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.id === "tasks" && activeCount > 0 && <em>{activeCount}</em>}
              {route === item.id && <i className="nav-indicator" />}
            </button>
          ))}
        </nav>
        <div className="aside-bottom">
          <span className="workspace-avatar">D</span>
          <div>
            本地工作空间<small>DobStudio / {APP_VERSION_LABEL}</small>
          </div>
          <span className="dot" />
        </div>
      </aside>

      <main>
        <header className="app-header">
          <div className="breadcrumb">
            <span>工作空间</span>
            <span>/</span>
            <strong>{currentLabel}</strong>
          </div>
          <div className="header-right">
            <button className="header-search" onClick={openProjectSearch}>
              <Icon name="search" size={16} />
              <span>搜索项目</span>
              <kbd>Ctrl K</kbd>
            </button>
            <span className="header-divider" />
            <span className="edition">{APP_VERSION_LABEL.toUpperCase()}</span>
            <span className="profile-avatar">D</span>
          </div>
        </header>

        <div className={`page-content route-${route}`}>
          <div className="page-heading">
            <div>
              <h1>
                {currentLabel}
                <span className="heading-dot">.</span>
              </h1>
            </div>
            {route !== "projects" && (
              <label className="project-select">
                <span>当前项目</span>
                <select
                  aria-label="当前项目"
                  value={selected}
                  onChange={(e) => leave(() => setSelected(e.target.value))}
                >
                  <option value="">选择项目</option>
                  {snapshot.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {route === "projects" && (
              <span className="heading-caption">让创作，简单一点。</span>
            )}
          </div>

          {error && (
            <div className="notice error" role="alert">
              {error}
              <button
                className="icon-button"
                aria-label="关闭错误提示"
                onClick={() => setError("")}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )}

          {message && (
            <div className="notice" role="status">
              <Icon name="check" size={16} />
              {message}
            </div>
          )}

          {route === "projects" && (
            <ProjectsView
              projects={snapshot.projects}
              jobs={snapshot.jobs}
              open={(id) =>
                leave(() => {
                  const saved = readEditingPosition();
                  rememberEditingPosition(
                    id,
                    saved?.projectId === id ? saved.cueIndex : 0,
                  );
                  setSelected(id);
                  setRoute("subtitles");
                })
              }
              importMedia={importMedia}
              importUrl={() => {
                setError("");
                linkDialog.current?.showModal();
              }}
            />
          )}

          {route === "subtitles" &&
            (project ? (
              <SubtitlePanel
                key={project.id}
                project={project}
                busy={busy}
                act={act}
                submit={submitTask}
                onDirty={setDirty}
              />
            ) : (
              <Empty />
            ))}

          {route === "dubbing" &&
            (project ? (
              <DubbingPanel
                key={project.id}
                project={project}
                busy={busy}
                act={act}
                submit={submitTask}
                settings={snapshot.settings}
              />
            ) : (
              <Empty />
            ))}

          {route === "tasks" && (
            <TasksView
              jobs={snapshot.jobs}
              projects={snapshot.projects}
              activeCount={activeCount}
              act={act}
            />
          )}

          {route === "settings" && (
            <SettingsPanel settings={snapshot.settings} act={act} />
          )}

          <footer className="page-footer">
            <span>DobStudio</span>
            <span>
              <i className="dot" />
              本地工作空间
            </span>
          </footer>
        </div>
      </main>

      <ImportLinkDialog
        dialogRef={linkDialog}
        error={error}
        onCreate={createProject}
      />
    </div>
  );
}
