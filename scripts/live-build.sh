#!/usr/bin/env bash
# Relates the build the deployed site serves to a commit on main, so the Pages jobs agree on what "live" means.
#
# Usage:
#   scripts/live-build.sh relation <site-url> <commit>   Prints `served=<build>` and `live=<relation>` once.
#   scripts/live-build.sh wait <site-url> <commit>       Waits until the served build is the commit or a descendant of it and every file of that build's precache manifest is served, then writes `build=<build>` to GITHUB_OUTPUT when it is set.
#
# The relation is that of the served build to the commit: `identical`, `older` (an ancestor of the commit), `newer` (a descendant of it) or `diverged`.
# Needs bash, curl, jq and the GitHub CLI; GH_TOKEN and GITHUB_REPOSITORY name the repository whose history relates the two builds. <site-url> ends in a slash.
set -euo pipefail

# Pages answers with `max-age=600` and its CDN caches a 404 as it caches a file, so a file requested before the deployment reached the edge can be answered with the cached 404 for that long (measured: the cache key ignores the query string, so no query defeats it). The wait outlasts that maximum with a margin for propagation, and a build that is still not live after it has failed to deploy.
CDN_MAX_AGE_SECONDS=600
PROPAGATION_MARGIN_SECONDS=180
WAIT_SECONDS="${MOTES_WAIT_SECONDS:-$((CDN_MAX_AGE_SECONDS + PROPAGATION_MARGIN_SECONDS))}"
POLL_SECONDS="${MOTES_POLL_SECONDS:-10}"

if [ "$#" -ne 3 ]; then
  echo "usage: $0 relation|wait <site-url> <commit>" >&2
  exit 2
fi
command="$1"
site="$2"
commit="$3"

# Prints `served=` and `live=` for the build the site serves now.
relation() {
  local served status
  served="$(curl -fsS --retry 3 "${site}version.json" | jq -er .build)"
  status="$(gh api "repos/${GITHUB_REPOSITORY}/compare/${served}...${commit}" --jq .status)"
  case "$status" in
    identical) live=identical ;;
    ahead) live=older ;;
    behind) live=newer ;;
    diverged) live=diverged ;;
    *) echo "unexpected comparison status '${status}' between ${served} and ${commit}" >&2; return 1 ;;
  esac
  printf 'served=%s\nlive=%s\n' "$served" "$live"
}

# The path of the site below its host, with both slashes: the prefix of every same-origin reference the shell makes.
site_rest="${site#*//}"
site_path="/${site_rest#*/}"

# The pattern a served file's content type must match: a script, style, module or page must be what its extension says; any other file must at least not be HTML (checked apart from this), which is what the CDN answers with for a file it does not hold.
type_pattern() {
  case "$1" in
    *.js | *.mjs) echo '^(text|application)/javascript' ;;
    *.css) echo '^text/css' ;;
    *.wasm) echo '^application/wasm' ;;
    *.html) echo '^text/html' ;;
    *) echo '.' ;;
  esac
}

# Fetches a file of the site into a path, printing the status and content type; a failed request prints `000 unreachable`.
fetch() {
  local meta
  if meta="$(curl -sS --retry 2 -o "$2" -w '%{http_code} %{content_type}' "${site}$1" 2> /dev/null)"; then
    printf '%s' "$meta"
  else
    printf '000 unreachable'
  fi
}

# Prints one line per file of the served build that the site does not yet serve as the build made it, and nothing once every file is served. The files are those of the precache manifest in the deployed service worker (the build's own list of every file the app needs offline) and every same-origin file the page references. A file is served when the answer is a 200 of the type its extension names, and, for a file the manifest gives a revision, with the content that revision is the MD5 of; the service worker and page must also belong to the build named by `version.json`. Files found served stay in `verified` and are not fetched again.
unserved() {
  local served="$1" verified="$2" work worker page manifest wanted path revision meta code type digest build
  work="$(mktemp -d)"
  worker="${work}/sw.js"
  page="${work}/index.html"
  meta="$(fetch sw.js "$worker")"
  if [ "${meta%% *}" != 200 ]; then
    echo "sw.js: answered ${meta}"
    rm -rf "$work"
    return 0
  fi
  manifest="$(grep -oE '\{url:"[^"]+",revision:(null|"[^"]*")\}' "$worker" | sed -E 's/^\{url:"([^"]+)",revision:"?([^"}]*)"?\}$/\1 \2/' || true)"
  if ! grep -q '^index\.html ' <<<"$manifest"; then
    echo "sw.js: holds no precache manifest naming index.html, so the files the build needs cannot be listed"
    rm -rf "$work"
    return 0
  fi
  meta="$(fetch index.html "$page")"
  if [ "${meta%% *}" != 200 ]; then
    echo "index.html: answered ${meta}"
    rm -rf "$work"
    return 0
  fi
  build="$(grep -oE 'content="[0-9a-f]{40}" name="motes-build"' "$page" | sed -E 's/^content="([0-9a-f]+)".*$/\1/' || true)"
  if [ "$build" != "$served" ]; then
    echo "index.html: names build '${build}', not the served build ${served}"
  fi
  # The manifest comes first and the first line of a file is the one kept, so a file the page references too is still held to its revision.
  wanted="$(
    {
      cat <<<"$manifest"
      grep -oE "(src|href)=\"${site_path}[^\"]+\"" "$page" | sed -E "s#^(src|href)=\"${site_path}([^\"]+)\"\$#\\2 null#" || true
    } | awk '!listed[$1]++'
  )"
  while read -r path revision; do
    if grep -Fxq -- "$path" "$verified"; then
      continue
    fi
    meta="$(fetch "$path" "${work}/file")"
    code="${meta%% *}"
    type="${meta#* }"
    if [ "$code" != 200 ]; then
      echo "${path}: answered ${code} (${type})"
    elif ! grep -Eq "$(type_pattern "$path")" <<<"$type" || { [ "${path##*.}" != html ] && grep -q '^text/html' <<<"$type"; }; then
      echo "${path}: answered 200 with content type ${type}, not the type its extension names"
    elif [ "$revision" != null ] && [ "$(openssl md5 < "${work}/file" | awk '{print $NF}')" != "$revision" ]; then
      digest="$(openssl md5 < "${work}/file" | awk '{print $NF}')"
      echo "${path}: content has digest ${digest}, not the manifest's ${revision}"
    else
      echo "$path" >> "$verified"
    fi
  done <<<"$wanted"
  rm -rf "$work"
}

case "$command" in
  relation)
    relation
    ;;
  wait)
    start="$SECONDS"
    verified="$(mktemp)"
    trap 'rm -f "$verified"' EXIT
    while true; do
      if output="$(relation 2>&1)"; then
        served="$(sed -n 's/^served=//p' <<<"$output")"
        live="$(sed -n 's/^live=//p' <<<"$output")"
        if [ "$live" = identical ] || [ "$live" = newer ]; then
          missing="$(unserved "$served" "$verified")"
          if [ -z "$missing" ]; then
            if [ "$live" = identical ]; then
              meaning="the commit itself"
            else
              meaning="a descendant of ${commit}"
            fi
            message="The deployed site serves build ${served}, ${meaning}, with all $(wc -l < "$verified" | tr -d ' ') files of its precache manifest and page; the checks run against it."
            echo "$message"
            if [ -n "${GITHUB_OUTPUT:-}" ]; then
              echo "build=${served}" >> "$GITHUB_OUTPUT"
            fi
            if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
              echo "$message" >> "$GITHUB_STEP_SUMMARY"
            fi
            exit 0
          fi
          last="build ${served} is live but these files are not served as it made them:"$'\n'"${missing}"
        else
          last="served build ${served} is ${live} relative to it"
        fi
      else
        last="the site could not be read: ${output}"
      fi
      if [ $((SECONDS - start)) -ge "$WAIT_SECONDS" ]; then
        echo "Commit ${commit} was not live after $((SECONDS - start)) seconds: ${last}." >&2
        exit 1
      fi
      sleep "$POLL_SECONDS"
    done
    ;;
  *)
    echo "unknown command '${command}'" >&2
    exit 2
    ;;
esac
