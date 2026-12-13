#!/usr/bin/env bash
# Keep secret values out of the terminal and out of report files.
set -euo pipefail
if ! command -v gitleaks >/dev/null; then
  echo 'Cannot scan for secrets. Install Gitleaks before you commit or push.' >&2
  exit 1
fi

scan() {
  gitleaks "$@" --no-banner --redact=100 --log-level error --exit-code 33 || {
    if [ "$?" = 33 ]; then
      echo 'Blocked. Gitleaks found a possible secret. Check the changes and commit messages.' >&2
    else
      echo 'Blocked. Gitleaks could not complete the scan.' >&2
    fi
    exit 1
  }
}

case "${1:-}" in
  staged) scan git --pre-commit --staged . ;;
  message) scan stdin < "$2" ;;
  history)
    # Include all ancestors of the specified tip, even for a new remote branch.
    revision=${2:---all}
    git log --format=%B "$revision" | scan stdin
    scan git --log-opts="--full-history --diff-merges=first-parent $revision" .
    ;;
  *) echo 'Use staged, message <file>, or history [tip].' >&2; exit 2 ;;
esac
