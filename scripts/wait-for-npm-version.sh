#!/usr/bin/env bash
# Waits until the npm registry lists a version of a package, so a job that must not run before the version can be installed does not run on a registry that has accepted it but not yet answers for it.
#
# Usage: scripts/wait-for-npm-version.sh <package> <version>
#
# The registry's CDN caches a package's document for `max-age=300` and its cache key includes the query string (measured), so each poll asks with a query no cache has seen and reads the registry's current answer instead of a cached "not found". Needs bash, curl and jq. Exits 1, listing the last answer, when the version is not listed within the wait.
set -euo pipefail

REGISTRY="${MOTES_REGISTRY:-https://registry.npmjs.org}"
# A version has been seen to stay unresolvable for over five minutes after its publish job finished; the wait is twice the CDN's five-minute cache, and the job running it has a timeout above it.
WAIT_SECONDS="${MOTES_WAIT_SECONDS:-600}"
POLL_SECONDS="${MOTES_POLL_SECONDS:-10}"

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <package> <version>" >&2
  exit 2
fi
package="$1"
version="$2"
# The registry's URL for a scoped name encodes the slash.
document="${REGISTRY}/${package/\//%2f}"

start="$SECONDS"
attempt=0
while true; do
  attempt=$((attempt + 1))
  if answer="$(curl -fsS "${document}?poll=${attempt}-$(date +%s)-${RANDOM}" 2>&1)"; then
    if jq -e --arg version "$version" '.versions[$version] != null' <<<"$answer" > /dev/null 2>&1; then
      echo "${package}@${version} is listed by the registry after ${attempt} attempt(s)."
      exit 0
    fi
    last="the registry lists other versions of it"
  else
    last="the registry answered: ${answer}"
  fi
  if [ $((SECONDS - start)) -ge "$WAIT_SECONDS" ]; then
    echo "${package}@${version} was not listed by the registry after $((SECONDS - start)) seconds and ${attempt} attempt(s): ${last}." >&2
    exit 1
  fi
  echo "attempt ${attempt}: ${package}@${version} is not listed yet (${last})." >&2
  sleep "$POLL_SECONDS"
done
