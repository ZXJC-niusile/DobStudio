# DobStudio Architecture Map

> Living architectural reference for DobStudio (`v2.0.0-beta`).
> Maintained as part of continuous architecture governance.

## 1. System Topology

DobStudio is an offline-first Windows desktop workstation with four cleanly separated layers:

```mermaid
flowchart TD
  Renderer["app/src (React 19 Renderer)"]
  Preload["app/electron/preload.cts (Sandboxed IPC Bridge)"]
  Main["app/electron (Electron Host Lifecycle & IPC)"]
  Studio["core/src/studio (Domain Contracts, Jobs, Repository, EngineClient, Executor)"]
  CoreLib["core/src (Media, ASR, Subtitles, LLM, Sidecar)"]
  Engine["engine/dobstudio_engine (Python CLI Worker: CosyVoice, XTTS, Demucs, FFmpeg)"]
  Website["website/ (Static GitHub Pages Product Site)"]

  Renderer -->|type-only & browser-safe subpaths| Studio
  Renderer -->|window.dobstudio| Preload
  Preload -->|IPC_CHANNELS| Main
  Main --> Studio
  Main --> CoreLib
  Studio --> CoreLib
  Studio -->|JSONL over stdio / manifest.json| Engine
```

## 2. Package & Module Boundaries

| Layer / Directory | Runtime | Ownership | Allowed Dependencies | Forbidden Dependencies |
|---|---|---|---|---|
| `core/src/types.ts`, `core/src/catalog.ts`, `core/src/studio/contracts.ts` | Universal (Node + Browser) | Canonical domain types, enums, defaults, validators, IPC contract | Pure TypeScript / each other (acyclic) | `node:*`, `electron`, `react`, `app/*` |
| `core/src/*.ts` | Node.js | Stack-agnostic subtitle, media, download, ASR, LLM, and sidecar primitives | `node:*`, internal `core/src/*` | `electron`, `react`, `app/*`, `core/src/studio/*` |
| `core/src/studio/*` | Node.js | Single-owner job queue, SQLite repository, task executor, Python engine client | `node:*`, `core/src/*` | `electron`, `react`, `app/*` |
| `app/electron/*` | Electron Main / Preload | Window lifecycle, security sandbox, native dialogs, IPC routing | `electron`, `node:*`, `@dobstudio/core`, `@dobstudio/core/studio` | `react`, `app/src/*` |
| `app/src/*` | Browser (Sandboxed Renderer) | UI layout, views, virtualization, editing session state | `react`, `@dobstudio/core/catalog`, `@dobstudio/core/studio/contracts`, `import type` | `electron`, `node:*`, runtime `@dobstudio/core` or `@dobstudio/core/studio` |
| `engine/dobstudio_engine/*` | Python 3 (Isolated CLI Worker) | Manifest validation, preflight checks, voice cloning, BGM separation, muxing | Python stdlib at import time; lazy `torch`/`TTS`/`cosyvoice`/`demucs` only in execution paths | Web servers, HTTP ports, SQLite |

## 3. State Ownership Map

| State Domain | Authoritative Owner | Persistence | Concurrency / Mutation Rule |
|---|---|---|---|
| Projects & Cues (`Project`, `revision`) | `core/src/studio/repository.ts` (`SQLite`) via `Jobs.save()` | `userData/studio.sqlite` (`projects` table) | Optimistic locking via `revision`; writes rejected while project has queued/running job |
| Task Queue & Active Job | `core/src/studio/jobs.ts` (`Jobs`) | `userData/studio.sqlite` (`jobs` table) + immutable request snapshot (API key stripped) | Strictly 1 active job globally; at most 1 queued/running job per project; interrupted jobs marked `failed` on startup |
| Runtime Settings (`Settings`) | `core/src/studio/repository.ts` | `userData/studio.sqlite` (`settings` table, singleton row `id=1`) | Validated via `validateSettings()`; snapshotted into each `TaskContext` at submission time |
| Sidecar Tools & ASR Models | `core/src/sidecar.ts` (`Sidecar`) | `userData/runtime/{bin,models}` | Serialized installation lock in Electron IPC host; blocked while any job is active |
| Renderer Session & Unsaved Draft | `app/src/` (React state) | In-memory (explicit save to IPC) | `dirty` flag guards route switches, project switches, and window close (`beforeunload` + `will-prevent-unload`) |
| Last Editing Position | `app/src/editingPosition` | `localStorage` (`dobstudio.editing-position`) | Best-effort UX preference; safe fallback when unavailable |

## 4. Production Constraints & Invariants

1. **Zero GPU / Python dependency for subtitle-only workflows**: `subtitles` and `export-video` tasks never invoke Python or load PyTorch.
2. **No authentication passthrough in downloader**: `assertNoAuthFlags` enforces anonymous public media access only.
3. **No secrets in job snapshots**: `provider.apiKey` is scrubbed before persisting task snapshots in SQLite.
4. **No HTTP/WebSocket daemon in Python engine**: communication uses versioned JSONL on stdout + `manifest.json` on disk.
5. **No silent fallback on BGM separation or overlong TTS**: Demucs failures and >1.25x speech overrun fail fast with actionable messages.
6. **Sandboxed Electron renderer**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, sender verified against `mainFrame`.
