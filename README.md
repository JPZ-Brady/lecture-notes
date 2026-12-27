# Lecture Notes Pipeline

English | [中文](README.zh-CN.md)

[![checks](https://github.com/JPZ-Brady/lecture-notes/actions/workflows/checks.yml/badge.svg)](https://github.com/JPZ-Brady/lecture-notes/actions/workflows/checks.yml)

A pipeline that turns English lecture recordings into structured Chinese study material: transcript,
bilingual summary, notes, glossary, mind map, Q&A cards and to-do items, all cross-checked against the
lecture slides. Transcription runs locally; the notes are written by an LLM API from the transcript text.
It was built for my own MSc lectures; this repository contains the code only, not the lecture material.
The UI, documentation and code comments are in Chinese.

<p align="center"><img src="docs/notes-page.png" width="760" alt="Generated notes page: navigation for key points, structured notes, bilingual sentences, glossary, mind map, review questions and to-dos"></p>

*A generated notes page, rendered offline from the built-in sample (`node make-notes.js --mock`); no real lecture content.*

## Pipeline

```
recording (.m4a/.wav) ──► whisper.cpp transcription ──► transcript (.srt/.txt)
        │                 (chunked, optional speaker       │
        │                  diarization: tools/diarize.py,   ▼
        │                  sherpa-onnx)              LLM note generation (JSON)
        │                                                   │
slides (.pdf/.pptx) ──► import-slides.js / read-slides.js ──┤  check notes against slides
                        slides-extract.py                   ▼
                                                 notes page (.html, from shell.html)
                                                            │
                                pick-cards.js / sync-fsrs.js ▼
                                     flashcards for the English Learning Desk
```

## Components

- `make-notes.js`: the main pipeline (transcription, LLM calls, rendering, archiving). `--mock`
  renders built-in sample data without any network access.
- `import-slides.js`, `read-slides.js`, `slides-extract.py`: organise slides by course and date,
  extract their text and build a course map.
- `trim-transcript.js`, `fix-errata.js`, `fix-embedded-json.js`, `rematch-excluded.js`: transcript
  clean-up, error corrections and repair of malformed model output.
- `weekly-review.js`, `similar-courses.js`, `md-view.js`: weekly review page, links to related
  public courses, Markdown preview.
- `*.cmd`: one-click launchers for Windows.
- `sync-fsrs.js`: writes the generated cards to `../English Learning/notes-cards.js`, so the two
  projects are expected to sit side by side under those folder names.
- `_test-*.js`, `_verify-*.js`: tests and output checks. CI runs the ones that need no private
  data on every pull request: the long-audio chunking self-test, a failure self-test with a fake
  whisper and a fake LLM (temporary files are removed, an empty transcript does not pass as good, one
  malformed reply does not lose the other parts of a long lecture), a check that the offline sample
  never reaches the study deck, the user-guide and launcher checks, and the 41 structure checks on a
  notes page rendered from the built-in sample (`make-notes.js --mock`). `_verify-slides.js` and
  `_verify-transcript.js` need your own slides and transcripts.

## Quick start

Requirements: Windows, Node.js, [whisper.cpp](https://github.com/ggerganov/whisper.cpp) with a
ggml model, and ffmpeg. Speaker diarization additionally needs Python and sherpa-onnx (optional).

```powershell
copy config.example.json config.json     # then point "model" at your ggml model
$env:DEEPSEEK_API_KEY = "..."            # the LLM key (see below)
node make-notes.js --check               # test the key and network
node make-notes.js --mock                # render sample notes offline (笔记\示例课程（离线测试）, never synced to the deck)
node make-notes.js "录音稿\your-transcript.txt"
```

Note generation calls the DeepSeek chat API (`deepseek-chat`), which the project was originally
built on in September 2026. The API key is read from `DEEPSEEK_API_KEY` or a local `.env` file and
is never stored in the repository.

## Privacy

Recordings, transcripts, notes, slides, timetables and logs are excluded via `.gitignore`. Course
codes in comments and documentation have been replaced with placeholders such as `DEMO1001M`, and
local paths with generic ones. Third-party models (the whisper ggml model and the sherpa-onnx
speaker model) are not bundled; download them from their respective projects.

## Related projects

- [notes-rag](https://github.com/JPZ-Brady/notes-rag): question answering over these notes with
  timestamped citations.
- [english-learning](https://github.com/JPZ-Brady/english-learning): the flashcard app that
  receives the generated cards.

## License

Released under the MIT License (see [LICENSE](LICENSE)).
