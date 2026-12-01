# NotesTaker for Linux

AI meeting notes for Linux. Records your microphone and system audio (PipeWire), transcribes locally, summarises with Claude.

## Run

```sh
npm install
npm run dev      # development with hot reload
npm test         # audio file checks
npm run build
```

Requires PipeWire (`pw-record`), standard on Ubuntu 22.10+, Fedora 34+.

## Speech engine (one-time)

```sh
./scripts/setup-whisper.sh                      # builds whisper.cpp, downloads small.en
MODEL=base.en-q5_1 ./scripts/setup-whisper.sh   # live-transcription model
```

Optional GPU acceleration: `sudo apt install libvulkan-dev glslc`, then `rm -rf vendor/whisper/build` and rerun the script.

## AI notes

Add a Claude API key in Settings (`Ctrl+,`). It is stored encrypted in the system keyring. `ANTHROPIC_API_KEY` in the environment also works.
