#!/bin/zsh
# compiles the port's engine (incl. formatter/output.ts) into a scratch build folder. usage: build.sh <dir> [srcroot]
SRC="${2:-/Library/Vibes/toolkit/drift-gate-forge/src/engine}"
cd /Library/Vibes/toolkit/drift-gate-forge
rm -rf "$1/build"
npx tsc --outDir "$1/build" --rootDir "$SRC" --module commonjs --moduleResolution node10 --target es2022 --strict --skipLibCheck --lib ES2022,DOM --resolveJsonModule --esModuleInterop --types node \
  "$SRC/engines/pipeline.ts" "$SRC/formatter/output.ts" "$SRC/index.ts"
