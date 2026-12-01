#!/usr/bin/env bash
# Print the plugin release version (x.y.z). Tag refs/tags/plugins-vX.Y.Z wins.
# workflow_dispatch passes the version in INPUT_VERSION.
set -euo pipefail

if [[ "${GITHUB_REF:-}" == refs/tags/plugins-v* ]]; then
  version="${GITHUB_REF_NAME#plugins-v}"
else
  version="${INPUT_VERSION:-}"
fi

if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "plugin version must be x.y.z, got '${version}'" >&2
  exit 1
fi

printf '%s\n' "$version"
