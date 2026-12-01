# Architecture Decision Records (ADRs)

## ADR-001: Browser-Safe Contract Subpath (`@dobstudio/core/studio/contracts`)
- **Status**: Accepted
- **Context**: Renderer components in `app/src/` need domain constants, enum lists, defaults, and types (e.g. `TTS_ENGINES`, `ASPECT_RATIOS`, `EXPORT_AUDIO_SOURCES`, `APP_VERSION_LABEL`), but `@dobstudio/core` and `@dobstudio/core/studio` re-export Node-only modules (`node:sqlite`, `node:child_process`, `node:fs`). Historically this caused renderer views to hardcode duplicate literal unions and arrays to avoid Vite bundle failures.
- **Decision**: Expose `@dobstudio/core/studio/contracts` as a dedicated browser-safe export alongside `@dobstudio/core/catalog`. Enforce via automated architecture checks that neither file imports `node:*` or Node-only modules, and that `app/src/**` never imports runtime values from Node-only barrels.
- **Consequences**: Renderer, Electron host, and Core share a single source of truth for all domain enums, validation helpers, and IPC channel names without bundler hacks.

## ADR-002: Unified LLM Transport & JSON Parsing (`core/src/llm.ts`)
- **Status**: Accepted
- **Context**: `providers.ts` and `highlights.ts` previously imported `chatCompletion` from `translator.ts`, coupling provider discovery and highlight extraction to the batch translator and its limiter/glossary dependencies. Additionally, `translator.ts` and `highlights.ts` contained duplicate copies of `extractJsonCandidates` and `isRecord`.
- **Decision**: Extract `core/src/llm.ts` containing the OpenAI-compatible `chatCompletion` primitive and shared structured-output helpers (`extractJsonCandidates`, `isRecord`). Re-export `chatCompletion` from `translator.ts` to preserve backwards compatibility.
- **Consequences**: Eliminates duplicate JSON extraction logic and removes the inverted dependency from `providers.ts` / `highlights.ts` onto `translator.ts`.

## ADR-003: Single Deep Boundary for TypeScript ↔ Python Engine (`core/src/studio/engineClient.ts`)
- **Status**: Accepted
- **Context**: TypeScript-to-Python worker invocation was split across `preflight.ts` (preflight CLI spawn + JSON parsing) and `executor.ts` (untyped manifest object assembly + JSONL event loop). Constants like protocol version `1` and dubbing defaults were duplicated across TS and Python.
- **Decision**: Consolidate the TS side of the `dobstudio_engine` CLI boundary into `core/src/studio/engineClient.ts` (`buildEngineManifest`, `parseEngineEvent`, `checkDubbingRuntime`, `runDubbingWorker`) and centralize Python constants in `engine/dobstudio_engine/protocol.py`. Enforce parity between TS and Python constants in automated architecture checks.
- **Consequences**: Protocol changes occur in one clear boundary per language and are verified automatically against drift.

## ADR-004: Canonical Media & Subtitle Primitives (`clips.ts`, `asr.ts`, `srt.ts`)
- **Status**: Accepted
- **Context**: Several low-level utilities had parallel implementations: `probeDurationSec` in `clips.ts` duplicated `mediaDurationSec` in `asr.ts`; `renumber` in `merge.ts` duplicated `reindex` in `srt.ts`; FFmpeg video export command assembly was duplicated between `clips.ts` (`burnSubtitles`) and `studio/executor.ts` (non-burn export).
- **Decision**: Establish one canonical implementation for each: `mediaDurationSec` in `asr.ts`, generic `reindex<T extends Cue>` in `srt.ts` (`renumber` delegates to it for API compatibility), and `exportVideo` in `clips.ts` (`burnSubtitles` delegates to it).
- **Consequences**: FFmpeg encoding flags, ffprobe invocation, and cue re-indexing have a single authoritative implementation.

## ADR-005: Electron Host Separation (`main.ts`, `ipc.ts`, `smoke.ts`)
- **Status**: Accepted
- **Context**: `app/electron/main.ts` (324 lines) interleaved app/window lifecycle, IPC handler business logic, a hoisted `installing` flag, and an 80-line `--smoke` test harness.
- **Decision**: Split into `main.ts` (window & app lifecycle), `ipc.ts` (sender-verified IPC router & runtime install guard), and `smoke.ts` (isolated `--smoke` runner), using `IPC_CHANNELS` from `@dobstudio/core/studio/contracts`.
- **Consequences**: Production startup path is short, auditable, and decoupled from smoke test orchestration.

## ADR-006: CSS Cascade Layer Discipline (`app/src/styles.css`)
- **Status**: Accepted
- **Context**: `app/src/styles.css` declared `@layer base, layout, components, motion;` at line 1, but a redesign pass appended 665 lines of unlayered overrides (lines 1754–2419) duplicating 94 selectors. Unlayered rules unconditionally override layered rules, making earlier layer edits silently ineffective.
- **Decision**: Merge all overrides back into their owning `@layer` blocks and enforce via automated architecture check that `styles.css` contains zero unlayered style rules.
- **Consequences**: Every UI selector has a predictable, single cascade home within `@layer base, layout, components, motion`.
