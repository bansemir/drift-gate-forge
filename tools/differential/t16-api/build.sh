#!/bin/zsh
SRC=/Library/Vibes/toolkit/drift-gate-forge/src/engine
cd /Library/Vibes/toolkit/drift-gate-forge
D=/private/tmp/claude-501/-Library-Vibes-toolkit/993645c6-e120-4ee2-8cae-88b7f9232a10/scratchpad/t16
rm -rf "$D/build"
npx tsc --outDir "$D/build" --rootDir "$SRC" --module commonjs --moduleResolution node10 --target es2022 --strict --skipLibCheck --lib ES2022,DOM --resolveJsonModule --esModuleInterop --types node \
  "$SRC/index.ts" "$SRC/models/request.ts"
