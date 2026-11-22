#!/bin/zsh
# compiles the port's engine into scratch build/ (CommonJS)
cd /Library/Vibes/toolkit/drift-gate-forge
rm -rf "$1/build"
npx tsc --outDir "$1/build" --rootDir src/engine --module commonjs --moduleResolution node10 --target es2022 --strict --skipLibCheck --lib ES2022,DOM --resolveJsonModule --esModuleInterop src/engine/parsers/zipReader.ts src/engine/parsers/serializerGuard.ts
