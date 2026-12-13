#!/usr/bin/env bash
# Used only by the protected release job. No infrastructure creation / updates.
set -euo pipefail
if [[ ${GITHUB_ACTIONS:-} != true || ${GITHUB_EVENT_NAME:-} != workflow_dispatch ||
      ${GITHUB_REF:-} != refs/heads/main || ${GITHUB_REF_PROTECTED:-} != true ]]; then
  echo "Refusing a release outside a protected main workflow dispatch." >&2
  exit 1
fi
: "${FLASH_GO_PROJECT:?Set the exact provisioned project name}"
[[ $FLASH_GO_PROJECT =~ ^[a-z][a-z0-9-]{2,38}[a-z0-9]$ ]]
directory=${1:?Pass the directory containing the three tested Lambda ZIPs}
declare -a functions=(presignup maintenance api)
declare -A files=([presignup]=presignup.zip [maintenance]=maintenance.zip [api]=lambda.zip)
declare -A revisions hashes deployed
# Fail before the first write on missing archives, a wrong destination or IAM error.
for key in "${functions[@]}"; do
  name="$FLASH_GO_PROJECT-$key"
  zip="$directory/${files[$key]}"
  unzip -tq "$zip"
  [[ $(unzip -Z1 "$zip") == bootstrap ]]
  hashes[$key]=$(openssl dgst -sha256 -binary "$zip" | openssl base64 -A)
  cfg=$(aws lambda get-function-configuration --function-name "$name" \
    --query '{rev:RevisionId,hash:CodeSha256,arch:Architectures[0],runtime:Runtime,status:LastUpdateStatus,state:State}')
  jq -e '.arch == "arm64" and .runtime == "provided.al2023" and .state == "Active" and .status == "Successful"' <<< "$cfg" >/dev/null
  revisions[$key]=$(jq -er '.rev' <<< "$cfg")
  deployed[$key]=$(jq -er '.hash' <<< "$cfg")
done
for key in "${functions[@]}"; do
  name="$FLASH_GO_PROJECT-$key"
  if [[ ${deployed[$key]} == "${hashes[$key]}" ]]; then
    echo "$name: identical code, skipping."
    continue
  fi
  aws lambda update-function-code --function-name "$name" \
    --revision-id "${revisions[$key]}" --zip-file "fileb://$directory/${files[$key]}" \
    --query 'FunctionName' --output text
  aws lambda wait function-updated --function-name "$name"
  actual=$(aws lambda get-function-configuration --function-name "$name" --query 'CodeSha256' --output text)
  [[ $actual == "${hashes[$key]}" ]] || { echo "Digest mismatch: $name" >&2; exit 1; }
  echo "$name: deployment verified."
done
