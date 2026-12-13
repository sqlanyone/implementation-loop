#!/usr/bin/env bash
# Use a temporary repository and a synthetic token. No network access is necessary.
set -euo pipefail
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir "$dir/work"
cp -R scripts "$dir/work/"
git init --bare --quiet "$dir/remote"
cd "$dir/work"
git init --quiet -b main
git config user.name Test
git config user.email '123+test'@'users.noreply.github.com'
git config core.hooksPath scripts/hooks
git add scripts
git commit -qm 'Add the hooks'

# Construct synthetic paths so the test file itself passes the privacy check.
for base in '/Users' '/home' 'C:\Users' 'D:\users'; do
  case "$base" in
    /*) separator='/' ;;
    *) separator='\' ;;
  esac
  for account in Test 'Example Person'; do
    printf '%s%s%s%strace.log\n' "$base" "$separator" "$account" "$separator" > sample
    git add sample
    if sh scripts/check-privacy.sh >"$dir/result" 2>&1; then
      echo 'The privacy check accepted a home path.' >&2
      exit 1
    fi
    grep -q 'email address or a local path' "$dir/result"
  done
done

token="ghp_$(printf '%s' 'synthetic fixture' | git hash-object --stdin | cut -c1-36)"
blocked() {
  if "$@" >"$dir/result" 2>&1; then
    echo 'A hook accepted the test token.' >&2
    exit 1
  fi
  grep -q 'Gitleaks found a possible secret' "$dir/result"
  if grep -qF "$token" "$dir/result"; then
    echo 'A hook printed the token.' >&2
    exit 1
  fi
}

printf '%s\n' "$token" > sample
git add sample
echo clean > sample
blocked git commit -qm 'Check the index rather than the working file'
git add sample
blocked git commit -qm "$token"
git commit -qm 'Add a clean file'
git push -q "$dir/remote" main
# Model a local commit made in a checkout without hooks.
printf '%s\n' "$token" > sample
git add sample
git -c core.hooksPath=/dev/null commit -qm 'Add a synthetic fixture'
echo clean > sample
git add sample
git commit -qm 'Remove the fixture'
blocked git push -q "$dir/remote" main
if PATH=/nonexistent /bin/bash scripts/check-secrets.sh staged 2>"$dir/missing"; then
  echo 'The check passed without Gitleaks.' >&2
  exit 1
fi
grep -q 'Cannot scan' "$dir/missing"
echo 'The Git hook tests passed.'
