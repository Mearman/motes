# Publishing the packages

> How the packages reach crates.io, PyPI and npm, and how to set up each registry's trusted publisher once. It is for the maintainers of this repository.

Every package is published at the version of each release tag:

- The crate `motes` and the command line `motes-cli` on crates.io.
- The Python package `motes` on PyPI. It has abi3 wheels for Linux x86_64 and aarch64, macOS universal2 and Windows x64, plus an sdist.
- `@mearman/motes-wasm` and `@mearman/motes` on npm.

Each GitHub release also carries the `motes` command line as a binary for Linux x86_64 and aarch64 (statically linked against musl), macOS aarch64 and x86_64, and Windows x64, with their checksums in `SHA256SUMS`. The `cli-binaries` job builds each on its own system, the smoke test holds their world digests to be the same, and `publish-cli-binaries` attaches them to the release.

## The release workflow

Everything happens in the one workflow, `.github/workflows/ci.yml`.

A push to `main` runs the checks, deploys the app to Pages and, when it is eligible, releases. A run is eligible when two things hold. There is a releasable conventional commit since the last release tag: the types `release.config.ts` releases, or any breaking change. At least `MIN_RELEASE_INTERVAL_HOURS` has passed since that release was published. Both are decided by `scripts/release-eligibility.ts`, run by the `eligibility` job, so the rule is unit-tested and not inline shell.

Releasing per merge outran crates.io, which refuses a new version of a crate once too many were published to it in a rolling 24 hours (HTTP 429, "You have published too many versions of this crate in the last 24 hours"; the check counts the crate's versions created in the last 24 hours, `src/controllers/krate/publish.rs` in <https://github.com/rust-lang/crates.io>, and the cap is operator configuration, `MAX_NEW_VERSIONS_DAILY`, not published; the observed cap for `motes` is twenty). The per-minute publish limit is separate (<https://github.com/rust-lang/crates.io/blob/main/src/rate_limiter.rs>). The interval is derived from that cap: automatic releases may use half of it, so ten a day, which a whole-hour interval of three hours meets (releases at least three hours apart number at most nine in any rolling day). The other half is left for manual runs and re-runs. A refused publish fails the job; once the window has room, `gh run rerun --failed` on that run, or a manual run naming the tag, publishes it, since every publish job skips a version its registry already holds.

How a release is reached without depending on cron delivery:

- A push that has a releasable commit but is inside the interval waits in the `eligibility` job until the interval ends, then releases, so a burst of merges yields one release at the end of the interval. The job is an ordinary running job, which GitHub does not drop. It sleeps in slices of `WAIT_SLICE_MS` and reads `main` after each, so it gives way, without releasing, within one slice of a newer commit reaching `main` (the job's timeout covers the interval plus those reads): that commit's own run waits and releases everything instead.
- The schedule (every three hours) is a best-effort catch-up and goes through the same eligibility check without waiting. GitHub documents scheduled runs as delayed or dropped under load (<https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#schedule>), so nothing relies on it.
- If the waiting run's checks fail, or it is cancelled, and nothing else fires, the commits wait for the next push to `main` after the interval, a scheduled run that is delivered, or a manual run: `gh workflow run ci.yml --repo Mearman/motes --ref main`. A manual run with no tag ignores the interval, so it is the operator's decision to spend the headroom.
- The `release` job checks eligibility again from the live state before it cuts a tag, and runs one at a time (queued, never cancelled), so two runs cannot both pass the interval for the same last release.

Once the checks pass, semantic-release runs in the `release` job. It reads the conventional commits since the last tag, creates the tag and the GitHub Release, and publishes nothing. The tag it creates is that job's output. `scripts/cut-release.ts` runs it. When semantic-release exits non-zero after creating exactly one new tag at `HEAD` and a published (not draft) GitHub release for it, which happens when its GitHub plugin resends a create request that had already succeeded and is answered with 422 `already_exists`, the step succeeds and hands that tag on. Any other failure fails the step.

When there is a tag, the same run checks out the tag's commit. It builds, smoke-tests and publishes every package. A tag pushed with `GITHUB_TOKEN` starts no workflow of its own, so nothing waits for the tag to start another run. When the commits warrant no release, the packaging and publish jobs skip.

A pull request runs the checks. It also builds, dry-runs and smoke-tests every package at the stand-in version `v9.9.9` from its own commit. The packaging is proven before a release needs it. A pull request never releases, deploys or publishes.

`scripts/stamp-version.ts` writes the tag's version into these files for the build only. Nothing is committed back.

- `Cargo.toml`, which the crate and, through maturin, the Python package take their version from.
- `Cargo.lock`.
- `packages/motes-wasm/package.json`.
- The root `package.json`, which is `@mearman/motes`. Its `workspace:*` dependency on `@mearman/motes-wasm` becomes that exact version.

## Order and reruns

`@mearman/motes` is the TypeScript layer over `@mearman/motes-wasm` and pins it at its own version. Its publish job, `publish-facade`, needs the job that publishes `@mearman/motes-wasm`, `publish-npm`. It also waits until the registry serves `@mearman/motes-wasm` at the tag's version. A consumer can therefore never install a version of `@mearman/motes` whose engine is not yet on the registry.

A run for a tag that already has binaries on its release replaces them with the ones it built, since `publish-cli-binaries` uploads with `--clobber`.

When a publish job fails, re-run the failed jobs of the same run:

```sh
gh run rerun <run-id> --failed
```

Alternatively, start the workflow by hand and name the tag:

```sh
gh workflow run ci.yml --repo Mearman/motes --ref main -f tag=v1.2.3
```

A manual run naming a tag skips the checks and the release. It builds and smoke-tests that tag's packages and publishes them. Each publish job skips a version its registry already holds, so the run finishes what an earlier run left unpublished. The tag already exists, so semantic-release would not cut it again.

## Trusted publishing

Every registry authenticates through OIDC trusted publishing, so no token is stored in the repository. Each publish job runs in its own GitHub environment. Each registry must trust this repository, the workflow file `ci.yml` and that environment.

Registering a publisher needs the owner's registry account, so it is a one-time manual setup:

| Registry  | Package               | Workflow file | Environment |
| --------- | --------------------- | ------------- | ----------- |
| crates.io | `motes`               | `ci.yml`      | `crates-io` |
| crates.io | `motes-cli`           | `ci.yml`      | `crates-io` |
| PyPI      | `motes`               | `ci.yml`      | `pypi`      |
| npm       | `@mearman/motes-wasm` | `ci.yml`      | `npm`       |
| npm       | `@mearman/motes`      | `ci.yml`      | `npm`       |

Until each is registered, its publish job fails and the others are unaffected. The exceptions are the command line, which waits for the engine crate, and the facade, which waits for `@mearman/motes-wasm`. To publish a tag again after registering, start the workflow by hand as above.

## GitHub environments

GitHub creates an environment the first time a job names it.

The publish jobs run in the run of the push to `main` that cut the tag, or in a manual run started on `main`. The run's ref is therefore the `main` branch, never the tag. To restrict publishing to `main`, give each environment a branch rule:

```sh
for name in crates-io pypi npm; do
  gh api --method PUT "repos/Mearman/motes/environments/$name" \
    --input - <<<'{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
  gh api --method POST "repos/Mearman/motes/environments/$name/deployment-branch-policies" \
    -f name=main -f type=branch
done
```

## crates.io

crates.io accepts a trusted publisher only for a crate that already exists. The first version must be published with an API token ([crates.io documentation](https://crates.io/docs/trusted-publishing)).

1. Create a token with the `publish-new` scope at <https://crates.io/settings/tokens>. From a checkout of the release tag, run `node scripts/stamp-version.ts v1.2.3`, then `cargo login` (paste the token), then `cargo publish --package motes --allow-dirty`. Revoke the token afterwards.
2. In the crate's settings on crates.io (Settings, Trusted Publishing, Add, GitHub), enter: repository owner `Mearman`, repository name `motes`, workflow filename `ci.yml`, environment `crates-io`.
3. Repeat both steps for `motes-cli`, the command line that installs the `motes` binary. Its first publish is `cargo publish --package motes-cli --allow-dirty`, once the engine crate exists at the same version.

## PyPI

PyPI accepts a pending publisher for a project that does not exist yet. The first trusted publish creates it ([PyPI documentation](https://docs.pypi.org/trusted-publishers/creating-a-project-through-oidc/)).

At <https://pypi.org/manage/account/publishing/>, under "Add a new pending publisher", GitHub tab, enter: PyPI project name `motes`, owner `Mearman`, repository name `motes`, workflow name `ci.yml`, environment name `pypi`.

## npm

npm accepts a trusted publisher only for a package that already exists. `npm-reserve` publishes a placeholder for the new name and registers the publisher in one step. It needs npm 11.15.0 or later, a login (`npm login`) and account-level two-factor authentication:

```sh
npm-reserve @mearman/motes-wasm --trust Mearman/motes --workflow ci.yml --environment npm
```

`@mearman/motes` already exists, so it only needs the trusted publisher registered. npm cannot edit a trusted publisher in place, and a package may hold more than one at once ([npm documentation](https://docs.npmjs.com/trusted-publishers)).

In the package's settings on npmjs.com (Settings, Trusted Publisher, GitHub Actions), add one with these values, allowing `npm publish`:

- Organisation or user: `Mearman`.
- Repository: `motes`.
- Workflow filename: `ci.yml`.
- Environment name: `npm`.

Delete any other publisher, since it no longer matches a publishing job. From the command line:

```sh
npm trust github @mearman/motes --repo Mearman/motes --file ci.yml --env npm --allow-publish
```

Without `npm-reserve`, publish a first version by hand from a checkout of its release tag:

1. Run `node scripts/stamp-version.ts v1.2.3`.
2. Run `pnpm build:wasm`.
3. Run `npm publish --access public` in `packages/motes-wasm/pkg`, so the placeholder development version is never published.

Then register the publisher with:

```sh
npm trust github @mearman/motes-wasm --repo Mearman/motes --file ci.yml --env npm --allow-publish
```

## Checking a release without publishing

Each build job runs its registry's dry run:

- `cargo publish --package motes --dry-run`.
- `maturin build` and `maturin sdist`.
- `npm publish --dry-run` on each packed npm tarball. It is skipped for a version npm already holds, since npm refuses even a dry run of one.

`scripts/consumer-smoke.sh <motes-wasm.tgz> <motes.tgz> <wheel-directory>` installs the built artefacts into throwaway projects:

- Node and a Vite build, for `@mearman/motes-wasm` alone and for `@mearman/motes` installed beside it.
- A Python virtual environment.
- A new Cargo project.

It checks that they all print the same snapshot digest, and that the TypeScript, Python and Rust snippets of the root README print what the README shows. CI runs it on every change, and the release runs it before publishing.
