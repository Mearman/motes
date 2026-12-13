#!/usr/bin/env bash
# Relates the build the deployed site serves to a commit on main, so the Pages jobs agree on what "live" means.
#
# Usage:
#   scripts/live-build.sh relation <site-url> <commit>   Prints `served=<build>` and `live=<relation>` once.
#   scripts/live-build.sh wait <site-url> <commit>       Waits until the served build is the commit or a descendant of it.
#
# The relation is that of the served build to the commit: `identical`, `older` (an ancestor of the commit), `newer` (a descendant of it) or `diverged`.
# Needs bash, curl, jq and the GitHub CLI; GH_TOKEN and GITHUB_REPOSITORY name the repository whose history relates the two builds. <site-url> ends in a slash.
set -euo pipefail

# Pages serves a deployment some time after it is made and caches responses for minutes; the wait outlasts both, and a build that is still not live after it has failed to deploy.
WAIT_SECONDS="${MOTES_WAIT_SECONDS:-600}"
POLL_SECONDS="${MOTES_POLL_SECONDS:-10}"

if [ "$#" -ne 3 ]; then
  echo "usage: $0 relation|wait <site-url> <commit>" >&2
  exit 2
fi
command="$1"
site="$2"
commit="$3"

# Prints `served=` and `live=` for the build the site serves now; the query is one no cache has seen.
relation() {
  local served status
  served="$(curl -fsS --retry 3 "${site}version.json?commit=${commit}&t=$(date +%s)" | jq -er .build)"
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

case "$command" in
  relation)
    relation
    ;;
  wait)
    start="$SECONDS"
    while true; do
      if output="$(relation 2>&1)"; then
        served="$(sed -n 's/^served=//p' <<<"$output")"
        live="$(sed -n 's/^live=//p' <<<"$output")"
        if [ "$live" = identical ] || [ "$live" = newer ]; then
          if [ "$live" = identical ]; then
            meaning="the commit itself"
          else
            meaning="a descendant of ${commit}"
          fi
          message="The deployed site serves build ${served}, ${meaning}; the checks run against it."
          echo "$message"
          if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
            echo "$message" >> "$GITHUB_STEP_SUMMARY"
          fi
          exit 0
        fi
        last="served build ${served} is ${live} relative to it"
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
