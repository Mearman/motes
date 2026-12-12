# Publishing the packages

Every package is published at the version of each release tag: the crate `motes` and the command line `motes-cli` on crates.io, the Python package `motes` on PyPI (abi3 wheels for Linux x86_64 and aarch64, macOS universal2 and Windows x64, and an sdist), and `@mearman/motes-wasm` and `@mearman/motes` on npm. semantic-release, in the `release` job of `.github/workflows/ci.yml`, reads the conventional commits since the last tag, creates the tag and the GitHub Release, and publishes nothing. That job then dispatches `.github/workflows/release-rust.yml` on the tag, because a tag pushed with `GITHUB_TOKEN` starts no workflow of its own, and that workflow builds, smoke-tests and publishes every package. `scripts/stamp-version.ts` writes the tag's version into `Cargo.toml` (which the crate and, through maturin, the Python package take their version from), `Cargo.lock`, `packages/motes-wasm/package.json` and the root `package.json` (`@mearman/motes`, whose `workspace:*` dependency on `@mearman/motes-wasm` becomes that exact version) for the build only; nothing is committed back.

`@mearman/motes` is the TypeScript layer over `@mearman/motes-wasm` and pins it at its own version, so its publish job (`publish-facade`) needs the job that publishes `@mearman/motes-wasm` (`publish-npm`) and waits until the registry serves `@mearman/motes-wasm` at the tag's version before publishing: a consumer can never install a version of `@mearman/motes` whose engine is not yet on the registry. When a publish job fails, re-run the failed jobs of the same run (`gh run rerun <run-id> --failed`) or dispatch the workflow on the tag again; the tag already exists, so semantic-release would not try again.

Every registry authenticates through OIDC trusted publishing, so no token is stored in the repository. Each publish job runs in its own GitHub environment, and each registry must trust this repository, the workflow file `release-rust.yml` and that environment. Registering a publisher needs the owner's registry account, so it is a one-time manual setup:

| Registry  | Package               | Workflow file      | Environment |
| --------- | --------------------- | ------------------ | ----------- |
| crates.io | `motes`               | `release-rust.yml` | `crates-io` |
| crates.io | `motes-cli`           | `release-rust.yml` | `crates-io` |
| PyPI      | `motes`               | `release-rust.yml` | `pypi`      |
| npm       | `@mearman/motes-wasm` | `release-rust.yml` | `npm`       |
| npm       | `@mearman/motes`      | `release-rust.yml` | `npm`       |

Until each is registered, its publish job fails and the others are unaffected. To publish a tag again after registering, dispatch the workflow on it: `gh workflow run release-rust.yml --repo Mearman/motes --ref v1.2.3`.

## GitHub environments

GitHub creates an environment the first time a job names it. To restrict publishing to release tags, create them in advance with a tag rule, for example:

```sh
for name in crates-io pypi npm; do
  gh api --method PUT "repos/Mearman/motes/environments/$name" \
    --input - <<<'{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
  gh api --method POST "repos/Mearman/motes/environments/$name/deployment-branch-policies" \
    -f name='v*' -f type=tag
done
```

## crates.io

crates.io accepts a trusted publisher only for a crate that already exists, and the first version must be published with an API token ([crates.io documentation](https://crates.io/docs/trusted-publishing)).

1. Create a token with the `publish-new` scope at <https://crates.io/settings/tokens>, then from a checkout of the release tag run `node scripts/stamp-version.ts v1.2.3`, `cargo login` (paste the token) and `cargo publish --package motes --allow-dirty`. Revoke the token afterwards.
2. In the crate's settings on crates.io (Settings, Trusted Publishing, Add, GitHub), enter: repository owner `Mearman`, repository name `motes`, workflow filename `release-rust.yml`, environment `crates-io`.
3. Repeat both steps for `motes-cli`, the command line that installs the `motes` binary (the first publish is `cargo publish --package motes-cli --allow-dirty` once the engine crate exists at the same version).

## PyPI

PyPI accepts a pending publisher for a project that does not exist yet; the first trusted publish creates it ([PyPI documentation](https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/)).

At <https://pypi.org/manage/account/publishing/>, under "Add a new pending publisher", GitHub tab, enter: PyPI project name `motes`, owner `Mearman`, repository name `motes`, workflow name `release-rust.yml`, environment name `pypi`.

## npm

npm accepts a trusted publisher only for a package that already exists. `npm-reserve` publishes a placeholder for the new name and registers the publisher in one step; it needs npm 11.15.0 or later, a login (`npm login`) and account-level two-factor authentication:

```sh
npm-reserve @mearman/motes-wasm --trust Mearman/motes --workflow release-rust.yml --environment npm
```

`@mearman/motes` already exists and used to be published by semantic-release from `ci.yml` (no environment); it is now published by `release-rust.yml` in the `npm` environment, so its trusted publisher must be registered again. npm cannot edit a trusted publisher in place, and a package may hold several at once ([npm documentation](https://docs.npmjs.com/trusted-publishers)). In the package's settings on npmjs.com (Settings, Trusted Publisher, GitHub Actions), add one with organization or user `Mearman`, repository `motes`, workflow filename `release-rust.yml` and environment name `npm`, allowing `npm publish`; then delete the one for `ci.yml`, which no longer publishes. From the command line:

```sh
npm trust github @mearman/motes --repo Mearman/motes --file release-rust.yml --env npm --allow-publish
```

Without `npm-reserve`, publish a first version by hand from a checkout of its release tag (`node scripts/stamp-version.ts v1.2.3`, `pnpm build:wasm`, then `npm publish --access public` in `packages/motes-wasm/pkg`, so the placeholder development version is never published) and register the publisher with:

```sh
npm trust github @mearman/motes-wasm --repo Mearman/motes --file release-rust.yml --env npm --allow-publish
```

## Checking a release without publishing

Each build job runs its registry's dry run: `cargo publish --package motes --dry-run`, `maturin build` and `maturin sdist`, and `npm publish --dry-run` on each packed npm tarball. `scripts/consumer-smoke.sh <motes-wasm.tgz> <motes.tgz> <wheel-directory>` installs the built artefacts into throwaway projects (Node and a Vite build for `@mearman/motes-wasm` alone and for `@mearman/motes` installed beside it, a Python virtual environment and a new Cargo project) and checks they all print the same snapshot digest; CI runs it on every change and the release runs it before publishing.
