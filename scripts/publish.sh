#!/usr/bin/env bash
# Publishes to npm the packages of dist/ (`bun run pack`) whose version it does not have: `latest`, or `next` for a
# candidate (a version with a hyphen). `--dry-run` does everything but sending them; every pull request runs that.
set -euo pipefail
cd "$(dirname "$0")/.."
for file in dist/*.tgz; do
  package=$(tar -xzOf "$file" package/package.json | jq -r '"\(.name)@\(.version)"')
  if npm view "$package" version > /dev/null 2>&1; then
    echo "$package is on npm already"
    continue
  fi
  case "${package##*@}" in *-*) tag=next ;; *) tag=latest ;; esac
  # `./`: npm takes `folder/name` for a repository on GitHub.
  npm publish "./$file" --tag "$tag" "$@"
done
