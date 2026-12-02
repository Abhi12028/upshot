<p align="center">
  <img src="resources/icon-128.png" width="96" alt="Upshot icon">
</p>

<h1 align="center">Upshot</h1>

<p align="center"><b>The meeting's over. Here's the upshot.</b><br>
AI meeting notes for Linux: records the call, transcribes it on your machine, and writes the notes.</p>

---

## What it does

- **Records both sides of the call.** Your microphone and system audio are captured as two separate tracks through PipeWire, so it works with Meet, Zoom, Teams, Slack or anything else that plays sound.
- **Transcribes locally.** Speech recognition runs on your CPU with [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). Audio never leaves your machine. No GPU, no compiler.
  - *Live:* NVIDIA Parakeet TDT 0.6B v2, for a running transcript during the call.
  - *Accuracy pass:* Cohere Transcribe, run after the call for the final transcript.
- **Writes the notes with Claude.** Summary, decisions and action items, generated once the accuracy pass is done.
- **Notices when a call starts.** Watches PipeWire for an active meeting and offers to record.
- **Knows your calendar.** Paste a secret iCal link and Upshot shows what's next and names each recording after its event.
- **Finds anything.** `Ctrl+K` searches every meeting's title, transcript and notes.

## Requirements

- Linux with PipeWire (`pw-record`): Ubuntu 22.10+, Fedora 34+, and most current distros.
- Node.js 24+ and npm.
- About 2 GB of disk space for the speech models.
- A Claude API key for AI notes (optional; recording and transcription work without one).

## Get started

```sh
git clone git@github.com:Abhi12028/upshot.git
cd upshot
npm install
./scripts/setup-models.sh   # one-time, ~2 GB: Parakeet (live) + Cohere Transcribe (accuracy)
npm run dev
```

## Setup inside the app

Open Settings with `Ctrl+,`.

| Setting | How |
| --- | --- |
| **Claude API key** | Paste your key. It is stored encrypted in the system keyring. `ANTHROPIC_API_KEY` in the environment also works. |
| **Calendar** | Paste your calendar's secret iCal address. Google Calendar: Settings → your calendar → *Secret address in iCal format*. |

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+K` | Search all meetings |
| `Ctrl+,` | Settings |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Run with hot reload |
| `npm run build` | Production build into `out/` |
| `npm start` | Preview the production build |
| `npm test` | WAV, chunker and calendar checks |
| `npm run typecheck` | TypeScript check |

## Project layout

```
src/
  main/        Electron main process: recording, speech worker, AI notes, calendar, search, secrets
  preload/     Safe bridge between main and renderer
  renderer/    React + Tailwind UI
  shared/      Types shared by both sides
scripts/       Model download and icon generation
resources/     App icons
```

`models/` and `vendor/` are downloaded locally and are not committed.

## Privacy

Audio and transcripts stay on your computer. The only network calls are the Claude API (when generating notes, sending the transcript text) and your calendar's iCal link.

## Status

Personal project, under active development. Packaged builds (AppImage/deb) with first-run model download are next.
