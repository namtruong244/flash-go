#!/usr/bin/env bash
# Intentionally local-only: no AWS profile, ambient credentials or remote URL.
set -euo pipefail
cd "$(dirname "$0")/.."
port=${DYNAMODB_LOCAL_PORT:-8000}
[[ $port =~ ^[1-9][0-9]{0,4}$ && $port -le 65535 ]] || { echo 'Invalid port' >&2; exit 1; }
endpoint="http://127.0.0.1:$port"
name=$(jq -c '{TableName}' dynamodb.json)
call() {
  curl -q --noproxy '*' --max-time 5 --silent --show-error \
    --aws-sigv4 'aws:amz:ap-southeast-1:dynamodb' --user local:local \
    -H 'Content-Type: application/x-amz-json-1.0' \
    -H "X-Amz-Target: DynamoDB_20120810.$1" --data-binary "$2" "$endpoint"
}
for i in {1..60}; do
  if response=$(call DescribeTable "$name" 2>/dev/null); then break; fi
  sleep 1
done
if [[ -z ${response:-} ]]; then echo "No DynamoDB Local on $endpoint" >&2; exit 1; fi
if jq -e '.__type // "" | endswith("ResourceNotFoundException")' <<< "$response" >/dev/null; then
  call CreateTable @dynamodb.json | jq -e '.TableDescription != null' >/dev/null
fi
for i in {1..60}; do
  response=$(call DescribeTable "$name")
  if jq -e '.Table.TableStatus == "ACTIVE"' <<< "$response" >/dev/null; then break; fi
  sleep 1
done
# Never drop an existing table on mismatch: it may contain useful developer data.
jq -e --slurpfile schema dynamodb.json '
  def keys: {base: .KeySchema, gsi: [.GlobalSecondaryIndexes[] |
    {IndexName, KeySchema, Projection}] | sort_by(.IndexName)};
  .Table.TableStatus == "ACTIVE" and (.Table | keys) == ($schema[0] | keys)
' <<< "$response" >/dev/null || { echo "Unexpected DynamoDB Local schema or state: $response" >&2; exit 1; }
ttl=$(call DescribeTimeToLive "$name" | jq -er '.TimeToLiveDescription.TimeToLiveStatus')
if [[ $ttl == DISABLED ]]; then
  call UpdateTimeToLive "$(jq -c '. + {TimeToLiveSpecification:{Enabled:true,AttributeName:"ttl"}}' <<< "$name")" | jq -e '.TimeToLiveSpecification.Enabled' >/dev/null
fi
call DescribeTimeToLive "$name" | jq -e '.TimeToLiveDescription |
  .AttributeName == "ttl" and (.TimeToLiveStatus == "ENABLED" or .TimeToLiveStatus == "ENABLING")' >/dev/null
echo "Ready: flash-go, GSI1, GSI2, ttl on $endpoint"
