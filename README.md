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
