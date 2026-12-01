#!/usr/bin/env bash
# Builds whisper.cpp's server into vendor/whisper and downloads the default model.
# Dev-only: packaged builds will ship a prebuilt binary (phase 5).
set -euo pipefail
cd "$(dirname "$0")/.."

TAG=v1.9.5
MODEL=${MODEL:-small.en-q5_1}
V=vendor/whisper
mkdir -p "$V" models

# cmake without sudo: a private venv if the system has none
CMAKE=$(command -v cmake || true)
if [ -z "$CMAKE" ]; then
  [ -x "$V/venv/bin/cmake" ] || { python3 -m venv "$V/venv" && "$V/venv/bin/pip" install -q cmake; }
  CMAKE="$V/venv/bin/cmake"
fi

[ -d "$V/src" ] || git clone -q --depth 1 --branch "$TAG" https://github.com/ggml-org/whisper.cpp "$V/src"

GPU=OFF
if [ -e /usr/include/vulkan/vulkan.h ] && command -v glslc >/dev/null; then GPU=ON; fi
"$CMAKE" -S "$V/src" -B "$V/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DGGML_VULKAN=$GPU >/dev/null
"$CMAKE" --build "$V/build" -j"$(nproc)" --target whisper-server whisper-cli whisper-bench >/dev/null
cp "$V/build/bin/whisper-server" "$V/build/bin/whisper-cli" "$V/build/bin/whisper-bench" "$V/"

f="models/ggml-$MODEL.bin"
if [ ! -s "$f" ]; then
  curl -fL --progress-bar -o "$f.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
  mv "$f.part" "$f"
fi
echo "whisper ready: $V/whisper-server (Vulkan: $GPU), model: $f"
