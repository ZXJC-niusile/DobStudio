#!/usr/bin/env node
/**
 * Automated architecture boundary, cycle, protocol-parity, and CSS layer checks.
 *
 * Zero external dependencies so it runs in <1s locally and in CI.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function fail(rule, detail) {
  failures.push(`[${rule}] ${detail}`);
}

function walk(dir, extensions) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        [
          "node_modules",
          "dist",
          "dist-electron",
          "release",
          "vendor",
          "__pycache__",
        ].includes(entry.name)
      ) {
        continue;
      }
      out.push(...walk(full, extensions));
    } else if (extensions.includes(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function rel(filePath) {
  return relative(ROOT, filePath).replace(/\\/g, "/");
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** Extract static import/export specifiers along with whether they are type-only. */
function parseImports(source) {
  const clean = stripComments(source);
  const imports = [];
  const regex =
    /\b(import|export)\s+(type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of clean.matchAll(regex)) {
    imports.push({
      kind: match[1],
      typeOnly: Boolean(match[2]),
      specifier: match[3],
    });
  }
  return imports;
}

function resolveLocalModule(fromFile, specifier) {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), specifier);
  const stripped = base.replace(/\.(js|cjs|mjs)$/, "");
  const candidates = [
    base,
    `${stripped}.ts`,
    `${stripped}.tsx`,
    `${stripped}.cts`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function checkCycles(label, files, getEdges) {
  const fileSet = new Set(files);
  const state = new Map(); // 0=unvisited, 1=visiting, 2=visited
  const stack = [];

  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    for (const next of getEdges(node)) {
      if (!fileSet.has(next)) continue;
      const st = state.get(next) ?? 0;
      if (st === 1) {
        const cycleStart = stack.indexOf(next);
        const cycle = [...stack.slice(cycleStart), next].map(rel).join(" -> ");
        fail(`no-cycles:${label}`, `Circular dependency detected: ${cycle}`);
      } else if (st === 0) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const file of files) {
    if ((state.get(file) ?? 0) === 0) dfs(file);
  }
}

/* ------------------------------------------------------------------ *
 * 1. Browser-safe core contract boundary
 * ------------------------------------------------------------------ */
const BROWSER_SAFE_CORE = [
  resolve(ROOT, "core/src/types.ts"),
  resolve(ROOT, "core/src/catalog.ts"),
  resolve(ROOT, "core/src/studio/contracts.ts"),
];
const BROWSER_SAFE_SET = new Set(BROWSER_SAFE_CORE);

for (const file of BROWSER_SAFE_CORE) {
  const imports = parseImports(readFileSync(file, "utf8"));
  for (const imp of imports) {
    if (imp.specifier.startsWith("node:")) {
      fail(
        "browser-safe-core",
        `${rel(file)} must not import ${imp.specifier}`,
      );
      continue;
    }
    const target = resolveLocalModule(file, imp.specifier);
    if (target && !BROWSER_SAFE_SET.has(target)) {
      fail(
        "browser-safe-core",
        `${rel(file)} imports non-browser-safe module ${rel(target)}`,
      );
    }
  }
}

/* ------------------------------------------------------------------ *
 * 2. Core stack-agnostic & unidirectional layer boundary
 * ------------------------------------------------------------------ */
const coreFiles = walk(resolve(ROOT, "core/src"), [".ts"]);
const coreStudioDir = resolve(ROOT, "core/src/studio");

for (const file of coreFiles) {
  const imports = parseImports(readFileSync(file, "utf8"));
  const inStudio = file.startsWith(coreStudioDir);
  for (const imp of imports) {
    if (
      imp.specifier === "electron" ||
      imp.specifier === "react" ||
      imp.specifier === "react-dom" ||
      imp.specifier.startsWith("@dobstudio/app")
    ) {
      fail("core-boundary", `${rel(file)} must not import ${imp.specifier}`);
    }
    const target = resolveLocalModule(file, imp.specifier);
    if (!inStudio && target && target.startsWith(coreStudioDir)) {
      fail(
        "core-layer-direction",
        `${rel(file)} (core library) must not depend on studio layer ${rel(target)}`,
      );
    }
  }
}

/* ------------------------------------------------------------------ *
 * 3. Renderer sandbox boundary
 * ------------------------------------------------------------------ */
const rendererFiles = walk(resolve(ROOT, "app/src"), [".ts", ".tsx"]);
for (const file of rendererFiles) {
  const imports = parseImports(readFileSync(file, "utf8"));
  for (const imp of imports) {
    if (imp.specifier === "electron" || imp.specifier.startsWith("node:")) {
      fail("renderer-sandbox", `${rel(file)} must not import ${imp.specifier}`);
    }
    if (
      !imp.typeOnly &&
      (imp.specifier === "@dobstudio/core" ||
        imp.specifier === "@dobstudio/core/studio")
    ) {
      fail(
        "renderer-browser-safe",
        `${rel(file)} has runtime import from Node barrel "${imp.specifier}"; use "@dobstudio/core/catalog" or "@dobstudio/core/studio/contracts"`,
      );
    }
  }
}

/* ------------------------------------------------------------------ *
 * 4. Preload sandbox & IPC channel parity
 * ------------------------------------------------------------------ */
const preloadFile = resolve(ROOT, "app/electron/preload.cts");
const preloadSrc = readFileSync(preloadFile, "utf8");
for (const imp of parseImports(preloadSrc)) {
  if (!imp.typeOnly) {
    fail(
      "preload-sandbox",
      `${rel(preloadFile)} must only contain type-only imports (found runtime import "${imp.specifier}")`,
    );
  }
}

const contractsDist = resolve(ROOT, "core/dist/studio/contracts.js");
if (!existsSync(contractsDist)) {
  fail(
    "build-prerequisite",
    "core/dist/studio/contracts.js missing; run `npm run build -w @dobstudio/core` first",
  );
} else {
  const contracts = await import(`file://${contractsDist.replace(/\\/g, "/")}`);
  for (const [method, channel] of Object.entries(contracts.IPC_CHANNELS)) {
    const expected = `invoke("${method}"`;
    if (!preloadSrc.includes(expected)) {
      fail(
        "ipc-parity",
        `${rel(preloadFile)} is missing preload binding for "${method}" (${channel})`,
      );
    }
    if (channel !== `studio:${method}`) {
      fail(
        "ipc-parity",
        `IPC_CHANNELS.${method} is "${channel}", expected "studio:${method}"`,
      );
    }
  }
  if (!preloadSrc.includes(`"${contracts.STUDIO_CHANGED_CHANNEL}"`)) {
    fail(
      "ipc-parity",
      `${rel(preloadFile)} does not reference STUDIO_CHANGED_CHANNEL ("${contracts.STUDIO_CHANGED_CHANNEL}")`,
    );
  }

  /* ---------------------------------------------------------------- *
   * 5. Cross-language TS <-> Python engine protocol parity
   * ---------------------------------------------------------------- */
  const pythonBin =
    process.env.DOBSTUDIO_PYTHON ||
    (process.platform === "win32" ? "python" : "python3");
  try {
    const pyOut = execFileSync(
      pythonBin,
      [
        "-c",
        [
          "import json",
          "from dobstudio_engine import protocol as p",
          "print(json.dumps({",
          "  'version': p.PROTOCOL_VERSION,",
          "  'engines': list(p.SUPPORTED_ENGINES),",
          "  'devices': list(p.SUPPORTED_DEVICES),",
          "  'defaultEngine': p.DEFAULT_ENGINE,",
          "  'defaultSeparateBgm': p.DEFAULT_SEPARATE_BGM,",
          "  'defaultDucking': p.DEFAULT_DUCKING,",
          "  'defaultBgmVolume': p.DEFAULT_BGM_VOLUME,",
          "}))",
        ].join("\n"),
      ],
      {
        cwd: resolve(ROOT, "engine"),
        encoding: "utf8",
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      },
    );
    const py = JSON.parse(pyOut);
    const checks = [
      ["PROTOCOL_VERSION", contracts.ENGINE_PROTOCOL_VERSION, py.version],
      ["TTS_ENGINES", [...contracts.TTS_ENGINES], py.engines],
      ["COMPUTE_DEVICES", [...contracts.COMPUTE_DEVICES], py.devices],
      [
        "DUBBING_DEFAULTS.engine",
        contracts.DUBBING_DEFAULTS.engine,
        py.defaultEngine,
      ],
      [
        "DUBBING_DEFAULTS.separateBgm",
        contracts.DUBBING_DEFAULTS.separateBgm,
        py.defaultSeparateBgm,
      ],
      [
        "DUBBING_DEFAULTS.ducking",
        contracts.DUBBING_DEFAULTS.ducking,
        py.defaultDucking,
      ],
      [
        "DUBBING_DEFAULTS.bgmVolume",
        contracts.DUBBING_DEFAULTS.bgmVolume,
        py.defaultBgmVolume,
      ],
    ];
    for (const [name, tsVal, pyVal] of checks) {
      if (JSON.stringify(tsVal) !== JSON.stringify(pyVal)) {
        fail(
          "protocol-parity",
          `${name} drift: TS=${JSON.stringify(tsVal)} vs Python=${JSON.stringify(pyVal)}`,
        );
      }
    }
  } catch (error) {
    fail(
      "protocol-parity",
      `Failed to verify Python protocol parity using "${pythonBin}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/* ------------------------------------------------------------------ *
 * 6. Circular dependency checks (TS + Python)
 * ------------------------------------------------------------------ */
const electronFiles = walk(resolve(ROOT, "app/electron"), [".ts", ".cts"]);
const allTsFiles = [...coreFiles, ...rendererFiles, ...electronFiles];
checkCycles("typescript", allTsFiles, (file) => {
  const edges = [];
  for (const imp of parseImports(readFileSync(file, "utf8"))) {
    const target = resolveLocalModule(file, imp.specifier);
    if (target) edges.push(target);
  }
  return edges;
});

const pyFiles = walk(resolve(ROOT, "engine/dobstudio_engine"), [".py"]);
checkCycles("python", pyFiles, (file) => {
  const src = readFileSync(file, "utf8");
  const edges = [];
  for (const match of src.matchAll(
    /^\s*from\s+\.([a-zA-Z0-9_]+)\s+import\b/gm,
  )) {
    const candidate = resolve(dirname(file), `${match[1]}.py`);
    if (existsSync(candidate)) edges.push(candidate);
  }
  return edges;
});

/* ------------------------------------------------------------------ *
 * 7. CSS cascade layer discipline (zero unlayered rules)
 * ------------------------------------------------------------------ */
const cssFile = resolve(ROOT, "app/src/styles.css");
const cssClean = stripComments(readFileSync(cssFile, "utf8"));
let depth = 0;
let token = "";
for (let i = 0; i < cssClean.length; i += 1) {
  const ch = cssClean[i];
  if (depth === 0) {
    if (ch === "{") {
      const header = token.trim().replace(/\s+/g, " ");
      if (!header.startsWith("@layer ")) {
        fail(
          "css-layers",
          `${rel(cssFile)} contains unlayered block "${header.slice(0, 60)}"`,
        );
      }
      token = "";
      depth += 1;
    } else if (ch === ";") {
      const stmt = token.trim().replace(/\s+/g, " ");
      if (stmt && !stmt.startsWith("@layer ")) {
        fail(
          "css-layers",
          `${rel(cssFile)} contains unlayered statement "${stmt}"`,
        );
      }
      token = "";
    } else {
      token += ch;
    }
  } else {
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
  }
}

if (failures.length > 0) {
  console.error("Architecture check FAILED:\n");
  for (const item of failures) {
    console.error(`  ✗ ${item}`);
  }
  process.exit(1);
}

console.log(
  `Architecture check PASSED (${allTsFiles.length} TS/TSX files, ${pyFiles.length} Python files, IPC + TS↔Python protocol parity, CSS cascade layers).`,
);
