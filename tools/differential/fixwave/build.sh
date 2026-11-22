#!/bin/zsh
# usage: build.sh <outdir> <engine-src-dir>   (CommonJS build of the engine, as tools/differential/README.md)
cd /Library/Vibes/toolkit/drift-gate-forge
rm -rf "$1"
npx tsc --outDir "$1" --rootDir "$2" --module commonjs --moduleResolution node10 --target es2022 --strict --skipLibCheck --lib ES2022,DOM --resolveJsonModule --esModuleInterop --types node --typeRoots /Library/Vibes/toolkit/drift-gate-forge/node_modules/@types "$2/index.ts"
