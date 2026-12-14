#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Clean previously generated JS so only the current source tree is packaged.
for package in core sdk; do
  if [ -d "packages/$package/dist" ]; then
    mv "packages/$package/dist" "$(mktemp -d)/dist"
  fi
done
npm run sdk
destination="${1:-dist}"
mkdir -p "$destination"
for name in core sdk; do
  file=$(npm pack --silent -w "packages/$name" --pack-destination "$destination")
  mv "$destination/$file" "$destination/$name.tgz"
done
