#!/usr/bin/env bash
# Build deployable, reproducible ZIPs. Does not upload, apply Terraform, or
# require any cloud credentials. Use the same Go, Python and zlib versions
# when comparing artifact hashes across machines.
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$PWD/infra/build"
mkdir -p "$out"
scratch=$(mktemp -d "$out/.build.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
export GOOS=linux GOARCH=arm64 CGO_ENABLED=0 GOWORK=off
cd backend
for cmd in lambda maintenance presignup; do
  go build -mod=readonly -trimpath -buildvcs=false -tags lambda.norpc \
    -ldflags="-s -w -buildid=" -o "$scratch/bootstrap" "./cmd/$cmd"
  python3 - "$scratch/bootstrap" "$scratch/$cmd.zip" <<'PY'
import pathlib, sys, zipfile
src, dst = map(pathlib.Path, sys.argv[1:])
elf = src.read_bytes()
if elf[:6] != b"\x7fELF\x02\x01" or int.from_bytes(elf[18:20], "little") != 183:
    raise SystemExit("not a Linux/arm64 ELF bootstrap")
entry = zipfile.ZipInfo("bootstrap", (1980, 1, 1, 0, 0, 0))
entry.create_system = 3
entry.external_attr = 0o100755 << 16
with zipfile.ZipFile(dst, "w") as archive:
    archive.writestr(entry, elf, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
if dst.stat().st_size > 50 * 1024 * 1024:
    raise SystemExit(f"{dst} exceeds the Lambda direct-upload size limit")
PY
done
# Only replace previously working archives after all three compiled.
for cmd in lambda maintenance presignup; do
  mv -f "$scratch/$cmd.zip" "$out/$cmd.zip"
done
python3 - "$out" <<'PY'
import hashlib, pathlib, sys
out = pathlib.Path(sys.argv[1])
for name in ("lambda", "maintenance", "presignup"):
    path = out / (name + ".zip")
    print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name)
PY
