import type { IconName } from "./visuals";

export interface RouteDefinition {
  readonly id: "projects" | "subtitles" | "dubbing" | "tasks" | "settings";
  readonly label: string;
  readonly icon: IconName;
}

export const ROUTES = [
  { id: "projects", label: "项目库", icon: "grid" },
  { id: "subtitles", label: "字幕工作台", icon: "captions" },
  { id: "dubbing", label: "声音与配音", icon: "wave" },
  { id: "tasks", label: "任务记录", icon: "layers" },
  { id: "settings", label: "运行设置", icon: "settings" },
] as const satisfies readonly RouteDefinition[];

export type Route = (typeof ROUTES)[number]["id"];

export function routeLabel(route: Route): string {
  return ROUTES.find((entry) => entry.id === route)!.label;
}
