#!/usr/bin/env bash
# Installs the built artefacts into throwaway projects outside the repository, as a user would, and runs the same small model in each: the WebAssembly package and the TypeScript package over it (`@mearman/motes`, installed beside the engine it depends on) each in Node and in a Vite build, the wheel with uv, and the crate by path from a new Cargo project. Every one must print the same snapshot digest and the same digest of a registered model's metrics, and every program the documentation shows must run and print what its page shows.
#
# Usage: scripts/consumer-smoke.sh <motes-wasm.tgz> <motes.tgz> <directory-holding-the-wheel>
# Needs node, npm, uv and cargo on PATH; Vite is installed from the registry into the throwaway project.
set -euo pipefail

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <motes-wasm.tgz> <motes.tgz> <wheel-directory>" >&2
  exit 2
fi
repo="$(cd "$(dirname "$0")/.." && pwd)"
engine="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
facade="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
wheels="$(cd "$3" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
echo "throwaway projects in $work" >&2

# The smoke model imports the WebAssembly package; the facade's copy imports the same names from the facade's entries instead, the world-building functions from its root and the model API from `@mearman/motes/models`.
smoke_model() {
  if [ "$1" = facade ]; then
    {
      printf 'import { createCubicLattice, createWorld } from "@mearman/motes";\nimport { evaluateModel } from "@mearman/motes/models";\n'
      grep -v '^import .* from "@mearman/motes-wasm";$' "$repo/packages/motes-wasm/test/smoke-model.ts"
    } > "$2/smoke-model.ts"
    # The model must import nothing from the engine directly, or the facade would go untested.
    if grep -q '@mearman/motes-wasm"' "$2/smoke-model.ts"; then
      echo "the facade's smoke model still imports the engine" >&2
      exit 1
    fi
  else
    cp "$repo/packages/motes-wasm/test/smoke-model.ts" "$2/"
  fi
}

# Node: a plain import of the installed packages. $1 names the consumer and which package the model imports; the rest are the tarballs installed.
node_consumer() {
  local name="$1"
  shift
  mkdir "$work/$name"
  smoke_model "$name" "$work/$name"
  (
    cd "$work/$name"
    printf '{ "name": "smoke", "private": true, "type": "module" }\n' > package.json
    npm install --no-audit --no-fund --silent "$@"
    printf 'import { smokeDigest } from "./smoke-model.ts";\nconsole.log(smokeDigest());\n' > run.ts
    node run.ts > digest
  )
}

# Vite: a production build of a page importing the packages. The bundle is then run in Node with fetch answering file: URLs, so what runs is exactly the JavaScript and WebAssembly asset Vite emitted.
vite_consumer() {
  local name="$1"
  local model="${name%-vite}"
  shift
  mkdir "$work/$name"
  smoke_model "$model" "$work/$name"
  (
    cd "$work/$name"
    printf '{ "name": "smoke-vite", "private": true, "type": "module" }\n' > package.json
    npm install --no-audit --no-fund --silent "$@" vite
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
}

node_consumer node "$engine"
vite_consumer vite "$engine"
# The facade is installed beside the engine tarball, which satisfies its dependency on the engine at the same version, as the registry does once both are published.
node_consumer facade "$engine" "$facade"
vite_consumer facade-vite "$engine" "$facade"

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
  cargo run --quiet --release --bin smoke > digest
)

# Every subpath the TypeScript package exports imports once it is installed as the README says, the optional peer the README asks for included.
(
  cd "$work/facade"
  node "$repo/scripts/readme-block.ts" TypeScript sh > install-peers.sh
  bash -euo pipefail install-peers.sh
  cp "$repo/scripts/consumer-smoke/imports.ts" .
  node imports.ts
  # The declarations of every subpath type check as a strict NodeNext project reads them, its libraries' declarations included.
  npm install --no-audit --no-fund --silent --no-save @types/node
  npx --no-install tsc --noEmit --strict --module nodenext --target es2024 --lib es2024,dom --types node declared.ts
  rm declared.ts
)
# Every program the documentation shows, saved, run and compared as its page says: in the project both npm packages are installed in, in the wheel's environment, and in a new Cargo project.
mkdir -p "$work/rust-example/src"
printf '[package]\nname = "example"\nversion = "0.0.0"\nedition = "2024"\npublish = false\n\n[dependencies]\nmotes = { path = "%s" }\n' "$repo/crates/motes" > "$work/rust-example/Cargo.toml"
CARGO_TARGET_DIR="$work/rust-example-target" node "$repo/scripts/run-doc-examples.ts" "$work/facade" "$work/python" "$work/rust-example"
# The TypeScript programs also type-check as a reader's project would check them.
(
  cd "$work/facade"
  npm install --no-audit --no-fund --silent --no-save @types/node
  rm -f imports.ts run.ts smoke-model.ts
  npx --no-install tsc --noEmit --strict --skipLibCheck --module nodenext --target esnext --types node ./*.ts
)

expected="$(cat "$work/rust/digest")"
failed=0
for consumer in node vite facade facade-vite python rust; do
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
