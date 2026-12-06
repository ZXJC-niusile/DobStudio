const storageKey = "dobstudio.editing-position";

export interface EditingPosition {
  projectId: string;
  cueIndex: number;
}

export function readEditingPosition(): EditingPosition | undefined {
  try {
    const raw =
      typeof localStorage === "undefined"
        ? null
        : localStorage.getItem(storageKey);
    const parsed = JSON.parse(raw || "null");
    if (
      parsed &&
      typeof parsed.projectId === "string" &&
      Number.isInteger(parsed.cueIndex) &&
      parsed.cueIndex >= 0
    ) {
      return parsed;
    }
  } catch {
    /* Storage may be unavailable. */
  }
}

export function rememberEditingPosition(projectId: string, cueIndex = 0): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(storageKey, JSON.stringify({ projectId, cueIndex }));
  } catch {
    /* Editing remains available without local preferences. */
  }
}

export function timecode(ms: number): string {
  const total = Math.max(0, Math.floor(ms));
  return `${String(Math.floor(total / 3600000)).padStart(2, "0")}:${String(Math.floor(total / 60000) % 60).padStart(2, "0")}:${String(Math.floor(total / 1000) % 60).padStart(2, "0")}.${String(total % 1000).padStart(3, "0")}`;
}
