import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildCacheRoot,
  hasForceFlag,
  hashInputs,
  isCacheDisabled,
  isOutputCurrent,
  restoreCachedOutput,
  saveCachedOutput,
} from "./build-cache.ts";

/**
 * Builds the npm package `@mearman/motes-wasm` into `packages/motes-wasm/pkg`: the engine compiled to WebAssembly by cargo, bound by `wasm-bindgen`, optimised by `wasm-opt`, and the TypeScript layer compiled beside it with one entry point for Node and one for browsers and workers. The entry points type-check the generated bindings against the layer's `Engine` interface, so a mismatch fails the build. Needs `cargo` with the `wasm32-unknown-unknown` target, `wasm-bindgen` at the version `crates/motes-wasm/Cargo.toml` pins, and `wasm-opt`. Supports two-stage memoisation in `.cache/motes-build` (`--force` or `MOTES_NO_CACHE=1` bypasses).
 */

const root = join(import.meta.dirname, "..");
const packageDirectory = join(root, "packages", "motes-wasm");
const output = join(packageDirectory, "pkg");
const bindings = join(output, "wasm");
const TARGET = "wasm32-unknown-unknown";
const MODULE = "motes_wasm";
const JSON_INDENT = 2;

const WASM_BINDGEN_FLAGS = ["--target", "web", "--weak-refs"] as const;
// The features rustc enables by default for the target; wasm-opt validates against them and never relaxes float semantics without --fast-math.
const WASM_OPT_FLAGS = [
  "-O3",
  "--enable-bulk-memory",
  "--enable-multivalue",
  "--enable-mutable-globals",
  "--enable-nontrapping-float-to-int",
  "--enable-reference-types",
  "--enable-sign-ext",
] as const;

function probe(command: string, args: readonly string[]): string {
  return execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/**
 * Runs a command, echoing it, and returns its standard output.
 * @param command - The program.
 * @param args - Its arguments.
 * @returns What it printed.
 */
function run(command: string, args: readonly string[]): string {
  process.stderr.write(`$ ${command} ${args.join(" ")}\n`);

  return probe(command, args);
}

/**
 * The TypeScript sources copied into the output, in every directory, which the compiler turns into JavaScript and declarations.
 * @returns Their paths.
 */
function sources(): string[] {
  return readdirSync(output, { encoding: "utf8", recursive: true })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
    .map((file) => join(output, file));
}

/**
 * Reads a string property of a parsed JSON value.
 * @param value - The value.
 * @param key - The property.
 * @returns Its string value.
 */
function stringProperty(value: unknown, key: string): string {
  if (typeof value === "object" && value !== null && key in value) {
    const property: unknown = Reflect.get(value, key);
    if (typeof property === "string") {
      return property;
    }
  }
  throw new Error(`expected a string ${key}`);
}

function buildWasmBinary(stage1Key: string, cacheRoot: string): void {
  run("cargo", ["build", "--package", "motes-wasm", "--target", TARGET, "--release", "--locked"]);
  const metadata: unknown = JSON.parse(
    run("cargo", ["metadata", "--format-version", "1", "--no-deps"]),
  );
  const compiled = join(
    stringProperty(metadata, "target_directory"),
    TARGET,
    "release",
    `${MODULE}.wasm`,
  );

  run("wasm-bindgen", [
    ...WASM_BINDGEN_FLAGS,
    "--out-dir",
    bindings,
    "--out-name",
    MODULE,
    compiled,
  ]);
  const optimised = join(bindings, `${MODULE}_bg.wasm`);
  run("wasm-opt", [...WASM_OPT_FLAGS, optimised, "-o", optimised]);
  saveCachedOutput({
    cacheRoot,
    key: stage1Key,
    namespace: "wasm-bin",
    outputDir: bindings,
    stateName: "wasm-bin",
  });
}

function emitTypeScriptPackage(): void {
  // The TypeScript layer and two entry points that instantiate the module and install it: synchronously from the file in Node, by fetching it beside the entry elsewhere (bundlers recognise the URL and emit the asset).
  cpSync(join(packageDirectory, "src"), output, { recursive: true });
  const entry = (instantiate: string): string =>
    [
      'import * as bindings from "./wasm/motes_wasm.js";',
      'import { installEngine } from "./engine.ts";',
      instantiate,
      "installEngine(bindings);",
      'export * from "./index.ts";',
      "",
    ].join("\n");
  writeFileSync(
    join(output, "node.ts"),
    `import { readFileSync } from "node:fs";\n${entry(
      'bindings.initSync({ module: readFileSync(new URL("./wasm/motes_wasm_bg.wasm", import.meta.url)) });',
    )}`,
  );
  writeFileSync(
    join(output, "browser.ts"),
    entry(
      'await bindings.default({ module_or_path: new URL("./wasm/motes_wasm_bg.wasm", import.meta.url) });',
    ),
  );
  // The model API's entry points install the engine through the main entry points, so importing only `@mearman/motes-wasm/model` is enough.
  writeFileSync(
    join(output, "node-model.ts"),
    'import "./node.ts";\nexport * from "./model/index.ts";\n',
  );
  writeFileSync(
    join(output, "browser-model.ts"),
    'import "./browser.ts";\nexport * from "./model/index.ts";\n',
  );
  run(join(root, "node_modules", ".bin", "tsc"), [
    "--declaration",
    "--ignoreConfig",
    "--lib",
    "es2023,esnext.disposable,dom",
    "--module",
    "nodenext",
    "--moduleResolution",
    "nodenext",
    "--rewriteRelativeImportExtensions",
    "--skipLibCheck",
    "--strict",
    "--exactOptionalPropertyTypes",
    "--noUncheckedIndexedAccess",
    "--target",
    "es2023",
    "--types",
    "node",
    "--rootDir",
    output,
    "--outDir",
    output,
    ...sources(),
  ]);
  for (const file of sources()) {
    rmSync(file);
  }

  // The published manifest: the development one with its paths made relative to pkg/ and the files the package ships.
  const development: unknown = JSON.parse(
    readFileSync(join(packageDirectory, "package.json"), "utf8"),
  );
  if (typeof development !== "object" || development === null) {
    throw new Error("packages/motes-wasm/package.json is not an object");
  }
  const published = Object.fromEntries(
    Object.entries(development).filter(([key]) => key !== "private"),
  );
  writeFileSync(
    join(output, "package.json"),
    `${JSON.stringify(
      {
        ...published,
        // Conditions match in order, so the declarations come first.
        exports: {
          ".": { types: "./node.d.ts", node: "./node.js", default: "./browser.js" },
          "./model": {
            types: "./node-model.d.ts",
            node: "./node-model.js",
            default: "./browser-model.js",
          },
        },
        files: ["*.js", "*.d.ts", "model/", "wasm/"],
        sideEffects: ["./node.js", "./browser.js", "./node-model.js", "./browser-model.js"],
      },
      null,
      JSON_INDENT,
    )}\n`,
  );
  copyFileSync(join(packageDirectory, "README.md"), join(output, "README.md"));
  copyFileSync(join(root, "LICENSE"), join(output, "LICENSE"));
}

function main(): void {
  // wasm-bindgen refuses a module produced by another version of its macro, so the generator must match the pin.
  const pinned = /wasm-bindgen = "=(?<version>[0-9.]+)"/u.exec(
    readFileSync(join(root, "crates", "motes-wasm", "Cargo.toml"), "utf8"),
  )?.groups?.version;
  if (pinned === undefined) {
    throw new Error("crates/motes-wasm/Cargo.toml must pin wasm-bindgen with =");
  }
  const installed = probe("wasm-bindgen", ["--version"]).trim();
  if (installed !== `wasm-bindgen ${pinned}`) {
    throw new Error(
      `need wasm-bindgen ${pinned}, found ${installed}: cargo install wasm-bindgen-cli --version ${pinned} --locked`,
    );
  }
  const rustcVersion = probe("rustc", ["--version"]).trim();
  const wasmOptVersion = probe("wasm-opt", ["--version"]).trim();

  const stage1Key = hashInputs(root, [
    { key: "target", kind: "value", value: TARGET },
    { key: "module", kind: "value", value: MODULE },
    { key: "rustc", kind: "value", value: rustcVersion },
    { key: "wasm-bindgen", kind: "value", value: installed },
    { key: "wasm-opt", kind: "value", value: wasmOptVersion },
    { key: "wasm-bindgen-flags", kind: "value", value: WASM_BINDGEN_FLAGS.join(" ") },
    { key: "wasm-opt-flags", kind: "value", value: WASM_OPT_FLAGS.join(" ") },
    { kind: "file", path: "Cargo.toml" },
    { kind: "file", path: "Cargo.lock" },
    { kind: "file", path: "rust-toolchain.toml" },
    { kind: "file", path: "crates/motes/Cargo.toml" },
    { kind: "file", path: "crates/motes-host/Cargo.toml" },
    { kind: "file", path: "crates/motes-wasm/Cargo.toml" },
    { kind: "dir", path: "crates/motes/src" },
    { kind: "dir", path: "crates/motes-host/src" },
    { kind: "dir", path: "crates/motes-wasm/src" },
  ]);

  const stage2Key = hashInputs(root, [
    { key: "stage1", kind: "value", value: stage1Key },
    { kind: "file", path: "packages/motes-wasm/package.json" },
    { kind: "file", path: "packages/motes-wasm/README.md" },
    { kind: "file", path: "LICENSE" },
    { kind: "file", path: "scripts/build-wasm.ts" },
    { kind: "file", path: "node_modules/typescript/package.json" },
    { kind: "dir", path: "packages/motes-wasm/src" },
  ]);

  const bypass = isCacheDisabled() || hasForceFlag();
  const cacheRoot = buildCacheRoot(root);

  if (
    !bypass &&
    isOutputCurrent({ cacheRoot, key: stage2Key, outputDir: output, stateName: "wasm-pkg" })
  ) {
    process.stderr.write("[build:wasm] up to date (cache hit)\n");

    return;
  }
  if (
    !bypass &&
    restoreCachedOutput({
      cacheRoot,
      key: stage2Key,
      namespace: "wasm-pkg",
      outputDir: output,
      stateName: "wasm-pkg",
    })
  ) {
    process.stderr.write("[build:wasm] restored packages/motes-wasm/pkg from cache\n");

    return;
  }

  rmSync(output, { force: true, recursive: true });
  if (
    !bypass &&
    restoreCachedOutput({
      cacheRoot,
      key: stage1Key,
      namespace: "wasm-bin",
      outputDir: bindings,
      stateName: "wasm-bin",
    })
  ) {
    process.stderr.write(
      "[build:wasm] restored wasm binary from cache (skipping cargo/wasm-bindgen/wasm-opt)\n",
    );
  } else {
    buildWasmBinary(stage1Key, cacheRoot);
  }

  emitTypeScriptPackage();
  saveCachedOutput({
    cacheRoot,
    key: stage2Key,
    namespace: "wasm-pkg",
    outputDir: output,
    stateName: "wasm-pkg",
  });
}

main();
