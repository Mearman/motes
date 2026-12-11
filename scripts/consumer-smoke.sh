#!/usr/bin/env bash
# Installs the built artefacts into throwaway projects outside the repository, as a user would, and runs the same small model in each: the npm package in Node and in a Vite build, the wheel with uv, and the crate by path from a new Cargo project. Every one must print the same snapshot digest and the same digest of a registered model's metrics.
#
# Usage: scripts/consumer-smoke.sh <npm-package.tgz> <directory-holding-the-wheel>
# Needs node, npm, uv and cargo on PATH; Vite is installed from the registry into the throwaway project.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <npm-package.tgz> <wheel-directory>" >&2
  exit 2
fi
repo="$(cd "$(dirname "$0")/.." && pwd)"
tarball="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
wheels="$(cd "$2" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
echo "throwaway projects in $work" >&2

# Node: a plain import of the installed package.
mkdir "$work/node"
cp "$repo/packages/motes-wasm/test/smoke-model.ts" "$work/node/"
(
  cd "$work/node"
  printf '{ "name": "smoke", "private": true, "type": "module" }\n' > package.json
  npm install --no-audit --no-fund --silent "$tarball"
  printf 'import { smokeDigest } from "./smoke-model.ts";\nconsole.log(smokeDigest());\n' > run.ts
  node run.ts > digest
)

# Vite: a production build of a page importing the package. The bundle is then run in Node with fetch answering file: URLs, so what runs is exactly the JavaScript and WebAssembly asset Vite emitted.
mkdir "$work/vite"
cp "$repo/packages/motes-wasm/test/smoke-model.ts" "$work/vite/"
(
  cd "$work/vite"
  printf '{ "name": "smoke-vite", "private": true, "type": "module" }\n' > package.json
  npm install --no-audit --no-fund --silent "$tarball" vite
  printf '<!doctype html><script type="module" src="/main.ts"></script>\n' > index.html
  # Relative asset URLs let the bundle find its WebAssembly beside it when read from disk, and the module-preload polyfill touches the DOM, which Node lacks; the bundle is otherwise Vite's default production build.
  printf 'export default { base: "./", build: { modulePreload: false } };\n' > vite.config.mjs
  printf 'import { smokeDigest } from "./smoke-model.ts";\nObject.defineProperty(globalThis, "smokeDigest", { value: smokeDigest() });\n' > main.ts
  npx --no-install vite build --logLevel warn
  ls dist/assets/*.wasm > /dev/null
  cat > run.mjs <<'RUN'
import { readFile, readdir } from "node:fs/promises";
const served = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.protocol !== "file:") return served(input, init);
  return new Response(await readFile(url), { headers: { "content-type": "application/wasm" } });
};
const entry = (await readdir("dist/assets")).find((file) => file.endsWith(".js"));
await import(new URL(`dist/assets/${entry}`, `file://${process.cwd()}/`).href);
console.log(globalThis.smokeDigest);
RUN
  node run.mjs > digest
)

# Python: the wheel installed into a fresh virtual environment.
mkdir "$work/python"
cp "$repo/crates/motes-py/tests/smoke_model.py" "$work/python/"
(
  cd "$work/python"
  uv venv --quiet .venv
  uv pip install --quiet --python .venv --no-index --find-links "$wheels" motes
  uv run --quiet --no-project --python .venv python -c "import smoke_model; print(smoke_model.smoke_digest())" > digest
)

# Rust: a new binary crate depending on motes by path.
mkdir -p "$work/rust/src"
cp "$repo/scripts/consumer-smoke/main.rs" "$work/rust/src/main.rs"
(
  cd "$work/rust"
  printf '[package]\nname = "smoke"\nversion = "0.0.0"\nedition = "2024"\npublish = false\n\n[dependencies]\nmotes = { path = "%s" }\n' "$repo/crates/motes" > Cargo.toml
  cargo run --quiet --release > digest
)

expected="$(cat "$work/rust/digest")"
failed=0
for consumer in node vite python rust; do
  actual="$(tr -d '\r' < "$work/$consumer/digest")"
  echo "$consumer $actual"
  if [ "$actual" != "$expected" ]; then
    failed=1
  fi
done
if [ "$failed" -ne 0 ]; then
  echo "the consumers disagree" >&2
  exit 1
fi
