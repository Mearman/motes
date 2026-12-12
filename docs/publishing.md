# Publishing the packages

Every package is published at the version of each release tag: the crate `motes` and the command line `motes-cli` on crates.io, the Python package `motes` on PyPI (abi3 wheels for Linux x86_64 and aarch64, macOS universal2 and Windows x64, and an sdist), and `@mearman/motes-wasm` and `@mearman/motes` on npm. Everything happens in the one workflow, `.github/workflows/ci.yml`. On a push to `main`, once the checks pass, semantic-release in its `release` job reads the conventional commits since the last tag, creates the tag and the GitHub Release, and publishes nothing; the tag it creates is that job's output. When there is one, the same run checks out the tag's commit and builds, smoke-tests and publishes every package (a tag pushed with `GITHUB_TOKEN` starts no workflow of its own, so nothing waits for the tag to start another run); when the commits warrant no release, the packaging and publish jobs skip. A pull request runs the checks and also builds, dry-runs and smoke-tests every package at the stand-in version `v9.9.9` from its own commit, so the packaging is proven before a release needs it; it never releases, deploys or publishes. `scripts/stamp-version.ts` writes the tag's version into `Cargo.toml` (which the crate and, through maturin, the Python package take their version from), `Cargo.lock`, `packages/motes-wasm/package.json` and the root `package.json` (`@mearman/motes`, whose `workspace:*` dependency on `@mearman/motes-wasm` becomes that exact version) for the build only; nothing is committed back.

`@mearman/motes` is the TypeScript layer over `@mearman/motes-wasm` and pins it at its own version, so its publish job (`publish-facade`) needs the job that publishes `@mearman/motes-wasm` (`publish-npm`) and waits until the registry serves `@mearman/motes-wasm` at the tag's version before publishing: a consumer can never install a version of `@mearman/motes` whose engine is not yet on the registry. When a publish job fails, re-run the failed jobs of the same run (`gh run rerun <run-id> --failed`), or start the workflow by hand naming the tag: `gh workflow run ci.yml --repo Mearman/motes --ref main -f tag=v1.2.3`. A manual run naming a tag skips the checks and the release, builds and smoke-tests that tag's packages and publishes them, and each publish job skips a version its registry already holds, so it finishes what an earlier run left unpublished. The tag already exists, so semantic-release would not cut it again.

Every registry authenticates through OIDC trusted publishing, so no token is stored in the repository. Each publish job runs in its own GitHub environment, and each registry must trust this repository, the workflow file `ci.yml` and that environment. Registering a publisher needs the owner's registry account, so it is a one-time manual setup:

| Registry  | Package               | Workflow file | Environment |
| --------- | --------------------- | ------------- | ----------- |
| crates.io | `motes`               | `ci.yml`      | `crates-io` |
| crates.io | `motes-cli`           | `ci.yml`      | `crates-io` |
| PyPI      | `motes`               | `ci.yml`      | `pypi`      |
| npm       | `@mearman/motes-wasm` | `ci.yml`      | `npm`       |
| npm       | `@mearman/motes`      | `ci.yml`      | `npm`       |

Until each is registered, its publish job fails and the others are unaffected (except the command line and the facade, which wait for the engine crate and `@mearman/motes-wasm` respectively). To publish a tag again after registering: `gh workflow run ci.yml --repo Mearman/motes --ref main -f tag=v1.2.3`.

## GitHub environments

GitHub creates an environment the first time a job names it. The publish jobs run in the run of the push to `main` that cut the tag, or in a manual run started on `main`, so the run's ref is the `main` branch, never the tag. To restrict publishing to `main`, give each environment a branch rule:

```sh
for name in crates-io pypi npm; do
  gh api --method PUT "repos/Mearman/motes/environments/$name" \
    --input - <<<'{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
  gh api --method POST "repos/Mearman/motes/environments/$name/deployment-branch-policies" \
    -f name=main -f type=branch
done
```

## crates.io

crates.io accepts a trusted publisher only for a crate that already exists, and the first version must be published with an API token ([crates.io documentation](https://crates.io/docs/trusted-publishing)).

1. Create a token with the `publish-new` scope at <https://crates.io/settings/tokens>, then from a checkout of the release tag run `node scripts/stamp-version.ts v1.2.3`, `cargo login` (paste the token) and `cargo publish --package motes --allow-dirty`. Revoke the token afterwards.
2. In the crate's settings on crates.io (Settings, Trusted Publishing, Add, GitHub), enter: repository owner `Mearman`, repository name `motes`, workflow filename `ci.yml`, environment `crates-io`.
3. Repeat both steps for `motes-cli`, the command line that installs the `motes` binary (the first publish is `cargo publish --package motes-cli --allow-dirty` once the engine crate exists at the same version).

## PyPI

PyPI accepts a pending publisher for a project that does not exist yet; the first trusted publish creates it ([PyPI documentation](https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/)).

At <https://pypi.org/manage/account/publishing/>, under "Add a new pending publisher", GitHub tab, enter: PyPI project name `motes`, owner `Mearman`, repository name `motes`, workflow name `ci.yml`, environment name `pypi`.

## npm

npm accepts a trusted publisher only for a package that already exists. `npm-reserve` publishes a placeholder for the new name and registers the publisher in one step; it needs npm 11.15.0 or later, a login (`npm login`) and account-level two-factor authentication:

```sh
npm-reserve @mearman/motes-wasm --trust Mearman/motes --workflow ci.yml --environment npm
```

`@mearman/motes` already exists, so it only needs the trusted publisher registered. npm cannot edit a trusted publisher in place, and a package may hold several at once ([npm documentation](https://docs.npmjs.com/trusted-publishers)). In the package's settings on npmjs.com (Settings, Trusted Publisher, GitHub Actions), add one with organization or user `Mearman`, repository `motes`, workflow filename `ci.yml` and environment name `npm`, allowing `npm publish`, and delete any other, which no longer matches a publishing job. From the command line:

```sh
npm trust github @mearman/motes --repo Mearman/motes --file ci.yml --env npm --allow-publish
```

Without `npm-reserve`, publish a first version by hand from a checkout of its release tag (`node scripts/stamp-version.ts v1.2.3`, `pnpm build:wasm`, then `npm publish --access public` in `packages/motes-wasm/pkg`, so the placeholder development version is never published) and register the publisher with:

```sh
npm trust github @mearman/motes-wasm --repo Mearman/motes --file ci.yml --env npm --allow-publish
```

## Checking a release without publishing

Each build job runs its registry's dry run: `cargo publish --package motes --dry-run`, `maturin build` and `maturin sdist`, and `npm publish --dry-run` on each packed npm tarball (skipped for a version npm already holds, since npm refuses even a dry run of one). `scripts/consumer-smoke.sh <motes-wasm.tgz> <motes.tgz> <wheel-directory>` installs the built artefacts into throwaway projects (Node and a Vite build for `@mearman/motes-wasm` alone and for `@mearman/motes` installed beside it, a Python virtual environment and a new Cargo project) and checks they all print the same snapshot digest; CI runs it on every change and the release runs it before publishing.
