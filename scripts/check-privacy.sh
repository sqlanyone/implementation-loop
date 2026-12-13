#!/bin/sh
# Run this check before a commit. Also inspect the changes by hand.
set -eu
cd "$(git rev-parse --show-toplevel)"

for key in GIT_AUTHOR_IDENT GIT_COMMITTER_IDENT; do
  identity=$(git var "$key")
  if ! printf '%s\n' "$identity" | grep -Eq '<([0-9]+\+)?[a-zA-Z0-9-]+@users\.noreply\.github\.com> [0-9]+ [+-][0-9]{4}$'; then
    echo "Use your GitHub noreply address for $key." >&2
    exit 1
  fi
done

private=$(git ls-files -- ':(glob)**/_local/**' ':(glob)**/_agentic/**' ':(glob)**/.env*')
if [ -n "$private" ]; then
  echo 'Remove private files from the Git index.' >&2
  exit 1
fi

pattern='([/\\][Uu]sers[/\\]+|/[h]ome/)[^/\\[:space:]'\''"]+|[[:alnum:]_.%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}'
# Accept only these complete upstream notices in the license file.
# Keep the scan output private. It can contain personal information.
matches=$(git grep --cached -IhE "$pattern" -- THIRD_PARTY_NOTICES.md || [ "$?" = 1 ])
while IFS= read -r line; do
  case "$line" in
    ''|'Copyright (c) 2016 Wilson Page <wilsonpage'@'me.com>'|\
    'Copyright (c) 2011 Juan Montoreano (juan'@'remolacha.biz), with Reserved Font Names "Lilita One"') ;;
    *) echo 'Check the new address or path in THIRD_PARTY_NOTICES.md.' >&2; exit 1 ;;
  esac
done <<END
$matches
END

if git grep --cached -IlE "$pattern" -- . ':!THIRD_PARTY_NOTICES.md'; then
  echo 'Check these files for an email address or a local path.' >&2
  exit 1
else
  result=$?
  [ "$result" = 1 ] || exit "$result"
fi
echo 'Git privacy checks passed.'
