#!/bin/sh
# Builds engine.wasm. Needs Emscripten and a KataGo checkout: ./build.sh ~/katago [native]
set -e
cd "$(dirname "$0")"; K="$1/cpp"; O=${OBJ:-/tmp/gocoach-$2}; mkdir -p "$O"
SRC="game/board game/boardhistory game/rules neuralnet/nninputs neuralnet/modelversion core/test core/global core/hash core/rand core/rand_helpers core/sha2 core/md5 core/timer core/bsearch core/fancymath"
FLAGS="-std=c++17 -O3 -DNDEBUG -I$K -I$K/external -fno-math-errno"
if [ "$2" = native ]; then CC="clang++ -fPIC"; FLAGS="$FLAGS -march=native"; else CC=emcc; FLAGS="$FLAGS -msimd128 -ffp-contract=off"; fi
for s in $SRC; do o="$O/$(basename $s).o"; [ -f "$o" ] || $CC $FLAGS -c "$K/$s.cpp" -o "$o" & done; wait
$CC $FLAGS -Wno-psabi -c engine.cpp -o "$O/engine.o"
if [ "$2" = native ]; then clang++ -shared -o "$O/engine.so" "$O"/*.o
else emcc -O3 -msimd128 -o engine.wasm "$O"/*.o --no-entry -sSTANDALONE_WASM -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=33554432 -sTOTAL_STACK=1048576 -sMALLOC=emmalloc; ls -l engine.wasm; gzip -9 -c engine.wasm | wc -c; fi
