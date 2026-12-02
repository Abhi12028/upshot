#!/usr/bin/env bash
# Downloads the speech models into models/ (~2 GB). Dev-only: packaged builds download on first run (phase 5).
#   live:     NVIDIA Parakeet TDT 0.6B v2, int8 (English)
#   accuracy: Cohere Transcribe, int8 (14 languages; Upshot uses English)
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p models
U=https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models
for m in sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8 sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01; do
  if [ -d "models/$m" ]; then echo "have $m"; continue; fi
  echo "downloading $m"
  curl -fL --retry 3 --progress-bar "$U/$m.tar.bz2" | tar xj -C models
  rm -rf "models/$m/test_wavs"
done
echo "speech models ready in models/"
