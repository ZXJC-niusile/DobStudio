import { useCallback, useEffect, useState } from "react";
import {
  formatErrorMessage,
  type Snapshot,
  type TaskRequest,
} from "@dobstudio/core/studio/contracts";
import { api, type Act } from "./bridge";
import {
  readEditingPosition,
  rememberEditingPosition,
} from "./editingPosition";
import type { Route } from "./routes";

export function useStudioSession() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [route, setRoute] = useState<Route>("projects");
  const [selected, setSelected] = useState(
    () => readEditingPosition()?.projectId ?? "",
  );
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(
    async () => setSnapshot(await api.snapshot()),
    [],
  );

  useEffect(() => {
    void refresh().catch((e) => setError(formatErrorMessage(e)));
    return api.onChange(
      () => void refresh().catch((e) => setError(formatErrorMessage(e))),
    );
  }, [refresh]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const leave = useCallback(
    (action: () => void) => {
      if (!dirty || window.confirm("字幕尚未保存，确定放弃修改？")) {
        setDirty(false);
        action();
      }
    },
    [dirty],
  );

  const act: Act = useCallback(async <T>(fn: () => Promise<T>) => {
    setError("");
    setMessage("");
    try {
      return await fn();
    } catch (e) {
      setError(formatErrorMessage(e));
    }
  }, []);

  const project = snapshot?.projects.find((p) => p.id === selected);
  const busy =
    snapshot?.jobs.some(
      (j) =>
        j.projectId === selected &&
        (j.status === "queued" || j.status === "running"),
    ) ?? false;
  const activeCount =
    snapshot?.jobs.filter(
      (j) => j.status === "running" || j.status === "queued",
    ).length ?? 0;

  const createProject = useCallback(
    async (value: string): Promise<boolean> => {
      const created = await act(() => api.createProject(value));
      if (!created) return false;
      setDirty(false);
      rememberEditingPosition(created.id);
      setSelected(created.id);
      setRoute("subtitles");
      await refresh();
      return true;
    },
    [act, refresh],
  );

  const submitTask = useCallback(
    async (request: TaskRequest) => {
      if (!project) return;
      const id = await act(() => api.submit(project.id, request));
      if (id) {
        setMessage("任务已提交，可在任务记录中查看进度");
        await refresh();
      }
    },
    [act, project, refresh],
  );

  return {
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
  };
}
