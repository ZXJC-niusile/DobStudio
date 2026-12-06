# Architecture Governance Log & Task Pool

## Baseline Verification Snapshot (Commit `9408162`)

- `npm run typecheck`: PASS
- `npm test`: Core 179/179 PASS, App 4/4 PASS
- `npm run build`: PASS (Vite 614ms, Electron tsc PASS)
- `npm run test:engine` (`DOBSTUDIO_TEST_MEDIA_BIN` set): 18/18 PASS
- `npm run smoke`: PASS
- `npm run test:editor`: PASS
- `npm run test:ui`: PASS
- `python website/check.py` & `node --check website/dist/site.js`: PASS

## Duplicate Implementation & Entropy Inventory

| ID | Category | Finding | Target Batch | Status |
|---|---|---|---|---|
| E-01 | SSOT | `WHISPER_MODELS` / model list hardcoded in 5 files (`types.ts`, `catalog.ts`, `contracts.ts`, `main.ts`, `SubtitlePanel.tsx`) | Batch 2 | Done |
| E-02 | SSOT | `TTS_ENGINES`, `COMPUTE_DEVICES`, `EXPORT_AUDIO_SOURCES`, `ASPECT_RATIOS`, `PICKER_KINDS` duplicated as inline unions/arrays across Core, Electron, UI | Batch 2 | Done |
| E-03 | SSOT | IPC channel names (`studio:*`, `studio:changed`) string-duplicated across `main.ts`, `preload.cts` | Batch 2 & 5 | Done |
| E-04 | Boundary | No browser-safe `@dobstudio/core/studio/contracts` subpath export; UI imports types from Node barrel | Batch 2 | Done |
| E-05 | Bug/SSOT | `SettingsPanel.tsx` hand-constructs preset config instead of calling `configFromPreset()`, breaking local presets (`apiKey` empty rejected by `validateSettings`) | Batch 2 | Done |
| E-06 | Dead Code | 9 unused imports/variables in `core/src/` (`run` x5, `ffprobe`, `dirname`, `cleanupTranscribeArtifacts`, `code`); `noUnusedLocals` disabled | Batch 3 | Done |
| E-07 | Duplicate | `clips.ts:probeDurationSec` duplicates `asr.ts:mediaDurationSec` | Batch 3 | Done |
| E-08 | Duplicate | `highlights.ts:jsonCandidates` & `isRecord` duplicate `translator.ts`; inverted dependency `providers.ts`/`highlights.ts` → `translator.ts` | Batch 3 | Done |
| E-09 | Duplicate | `merge.ts:renumber` duplicates `srt.ts:reindex`; inline `.map((c,i)=>({...c,index:i+1}))` in `executor.ts` & `main.ts` | Batch 3 | Done |
| E-10 | Duplicate | FFmpeg video export flags duplicated between `clips.ts:burnSubtitles` and `studio/executor.ts` | Batch 3 | Done |
| E-11 | Shallow/Boundary | TS ↔ Python worker boundary split across `preflight.ts` and untyped inline code in `executor.ts` | Batch 3 | Done |
| E-12 | Engine | `worker.py:render()` is a 175-line monolith with duplicated ffprobe & ffmpeg mux calls and magic literals; `cosyvoice_adapter.py` skips `validate_model_directory` | Batch 4 | Done |
| E-13 | Electron | `main.ts` (324L) mixes lifecycle, IPC handlers, hoisted `installing` flag, pre-trim URL validation bug, and 80L `--smoke` harness | Batch 5 | Done |
| E-14 | Frontend | `App.tsx` (449L) mixes session state, 3 parallel route tables, inline TasksView, ImportLinkDialog, dead empty eyebrow JSX, duplicated search shortcut | Batch 6A | Done |
| E-15 | Frontend | `editingPosition.tsx` mixes localStorage persistence, timecode formatter, and React `TrackStrip` component | Batch 6A | Done |
| E-16 | CSS | `styles.css` (2419L) has 665 lines of unlayered EOF overrides duplicating 94 selectors and subverting `@layer base, layout, components, motion` | Batch 6B | Done |
| E-17 | Guardrails | No automated architecture boundary / cycle / cross-language parity / CSS layer checks; no GitHub Actions CI for core/app/engine | Batch 7 | Done |

## Deferred / Product Decisions (Do Not Break)

- **Core library modules without active Desktop UI callers** (`highlights.ts`, `resume.ts`, `providers.ts:listModels/testConnection`, `clips.ts:cutClip`, `cover.ts`, `audioFormat.ts`): Explicitly covered by 179 unit tests as part of the `@dobstudio/core` stack-agnostic library contract. Preserved intact; only internal duplication and dead imports cleaned up.
- **Website static bundle** (`website/dist/*`): Deployed directly via `.github/workflows/pages.yml` and checked by `website/check.py`. Out of scope for source restructuring unless bugs are found.
- **Third-party vendored code** (`engine/vendor/*`): Strictly untouched to preserve upstream Apache-2.0 / MIT integrity.

## Round Progress

- **Batch 1**: Baseline verified & living architecture docs initialized (`23728f2`).
- **Batch 2**: Consolidated domain enums, defaults, IPC channel registry, and browser-safe `@dobstudio/core/studio/contracts`; migrated Core, Electron, and Renderer; fixed `SettingsPanel` local preset handling via `configFromPreset()` (`af41a8a`).
- **Batch 3**: Eliminated 9 unused symbols + enabled `noUnusedLocals`/`noUnusedParameters`; extracted `llm.ts` & `studio/engineClient.ts` (deleted `preflight.ts`); unified `mediaDurationSec`, generic `reindex`, and `exportVideo` (`5a067ff`).
- **Batch 4**: Centralized Python engine constants in `protocol.py`, unified model directory validation in `cosyvoice_adapter.py`, decomposed `worker.py:render()` into cohesive stage helpers (`c096a8b`).
- **Batch 5**: Separated Electron main process into `main.ts` (lifecycle), `ipc.ts` (sender-verified IPC router + scoped `installing` lock + trimmed source check), and `smoke.ts` (isolated `--smoke` runner) (`221aaa2`).
- **Batch 6A**: Decomposed frontend into canonical `routes.ts`, `useStudioSession.ts`, `TasksView.tsx`, `ImportLinkDialog.tsx`, pure `editingPosition.ts`, and `components/TrackStrip.tsx` (`2794bd6`).
- **Batch 6B**: Consolidated `app/src/styles.css` inside `@layer base, layout, components, motion, responsive`; eliminated 665 lines of unlayered EOF overrides and duplicate responsive media blocks; fixed `.project-list` list-view override bug and restored `.art-1..3` card gradients (`b7c164b`).
- **Batch 7**: Added zero-dependency `scripts/check-architecture.mjs` (`npm run check:arch`, wired into `npm run verify`), `npm run format:check`, and `.github/workflows/ci.yml`; verified 0 unused symbols, 0 cycles, browser-safe boundaries, IPC & TS↔Python protocol parity, and CSS layer discipline across all 48 TS/TSX + 9 Python files.
