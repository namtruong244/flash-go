#!/usr/bin/env bash
# Offline regression test for the protected release job. Never invokes AWS.
set -euo pipefail
cd "$(dirname "$0")/../.."
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
export FAKE_AWS_STORE="$sandbox"
export FLASH_GO_PROJECT=fixture GITHUB_ACTIONS=true GITHUB_REF=refs/heads/main
export GITHUB_REF_PROTECTED=true GITHUB_EVENT_NAME=workflow_dispatch
cat > "$sandbox/aws" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
test "$1" = lambda
verb=$2
shift 2
while [[ $# -gt 0 ]]; do
  case "$1" in
    --function-name) name=$2; shift 2;;
    --query) query=$2; shift 2;;
    --zip-file) file=${2#fileb://}; shift 2;;
    --revision-id) revision=$2; shift 2;;
    --output) shift 2;;
    function-updated) shift;;
    *) exit 99;;
  esac
done
case "$name" in
  fixture-api|fixture-maintenance|fixture-presignup) ;;
  *) exit 98;;
esac
path="$FAKE_AWS_STORE/$name"
case "$verb" in
  get-function-configuration)
    if [[ $query == CodeSha256 ]]; then
      if [[ ${FAIL_DIGEST:-} == 1 ]]; then echo wrong; else cat "$path"; fi
    else
      code=old
      if [[ -f $path ]]; then code=$(cat "$path"); fi
      jq -n --arg hash "$code" '{rev:"r123", hash:$hash, arch:"arm64", runtime:"provided.al2023", status:"Successful", state:"Active"}'
    fi;;
  update-function-code)
    [[ $revision == r123 ]]
    echo "$name" >> "$FAKE_AWS_STORE/updates"
    openssl dgst -sha256 -binary "$file" | openssl base64 -A >"$path";;
  wait) test -s "$path";;
  *) exit 97;;
esac
MOCK
chmod +x "$sandbox/aws"
export PATH="$sandbox:$PATH"
[[ $(command -v aws) == "$sandbox/aws" ]]
release=infra/scripts/publish-lambdas.sh
if GITHUB_REF=refs/heads/feature "$release" infra/build 2>/dev/null; then exit 1; fi
if GITHUB_EVENT_NAME=push "$release" infra/build 2>/dev/null; then exit 1; fi
if GITHUB_REF_PROTECTED=false "$release" infra/build 2>/dev/null; then exit 1; fi
[[ ! -e $sandbox/updates ]]
"$release" infra/build
"$release" infra/build
[[ $(wc -l <"$sandbox/updates") == 3 ]]
printf old > "$sandbox/fixture-api"
if FAIL_DIGEST=1 "$release" infra/build 2>/dev/null; then exit 1; fi
[[ $(wc -l <"$sandbox/updates") == 4 ]]
echo "Offline release checks passed."
