# Aether

A private computer-use agent for your desktop. You speak or type, and Aether looks at the screen, moves the cursor smoothly, clicks, types and checks each result before the next step. It runs locally by default. When you choose, it can use fast cloud models instead.

---

## 1 · Requirements

- **Node.js 20 or newer** and npm
- **Windows 10 (2004+) / 11**, **macOS 12+**, or **Linux (X11)**
- For private, on-device use: **[Ollama](https://ollama.com/download)**

## 2 · Install and run

```bash
cd aether
npm install
npm start           # builds, then launches Aether
```

Aether runs in the system tray (menu bar on macOS). It has no dock or taskbar icon. On first launch a short welcome checks your hardware and suggests a mode. After that, press **Alt + Space** at any time.

`npm run dev` does the same but also writes logs to the terminal. `npm run dist` builds an installer (NSIS on Windows, DMG on macOS, AppImage on Linux) into `release/`.

> **Windows:** `@nut-tree-fork/nut-js` ships prebuilt binaries, so no compiler is needed. If `npm install` reports a native-module error, install the Visual Studio Build Tools ("Desktop development with C++") and run `npm install` again.
>
> **macOS:** On first use, allow Aether under **System Settings → Privacy & Security** for **Accessibility** (mouse and keyboard control), **Screen Recording** (seeing the screen) and **Microphone** (voice).

## 2½ · See it work: demo and self-test

**Demo.** No model or key is needed:

```bash
npm run demo
```

This opens a small *Notes* app and types a request into Aether's bar. Aether then does the whole task with your real mouse and keyboard. It marks the "New note" button, opens a note, types the title, pastes the details, drags the priority slider, scrolls the list, pauses for 3 seconds before saving, and saves. A fixed script plays the model's part, so you see the full loop without any setup. **Move your mouse at any point and Aether stops.**

`npm run demo:live` runs the same task, but your configured model (Ollama or cloud) plans every step from the screen.

**Self-test.** This automated check prints a pass/fail report and saves it to `selftest-report.txt` in the settings folder:

```bash
npm run selftest          # 14 checks of capture, live view, cursor, clicks, typing, keys, scroll, drag, takeover, the full loop
npm run selftest:model    # also asks your real model to find and click a randomly placed button
```

Don't touch the mouse or keyboard while it runs (about 30 seconds), because moving the mouse counts as taking over.

## 3 · Local models (Ollama)

Install Ollama, then pull a vision model that suits your machine:

| Your machine                              | Pull                              |
| ----------------------------------------- | --------------------------------- |
| 24 GB+ GPU memory, or Apple M-series Max/Ultra | `ollama pull qwen2.5vl:32b`  |
| 8–16 GB GPU, or a 16 GB+ Mac              | `ollama pull qwen2.5vl:7b` *(recommended)* |
| Also good at this size                    | `ollama pull llama3.2-vision:11b` |
| CPU only / under 8 GB                     | `ollama pull qwen2.5vl:3b`        |
| 64 GB+ workstation                        | `ollama pull qwen2.5vl:72b` or `llama3.2-vision:90b` |

With **Choose automatically** on (the default), Aether picks the strongest installed vision model that fits your GPU memory. It loads that model as soon as Aether starts, so your first command doesn't wait for it.

Qwen2.5-VL is usually the most accurate at locating buttons and fields on screen. Llama 3.2 Vision is a solid alternative.

## 4 · Fast cloud backends (optional)

Open **Preferences** from the tray, or type `preferences` in the bar. Paste a key, press **Save**, then **Test**. Keys are encrypted with your OS keychain (Electron `safeStorage`) and stay in the main process. The windows never see them.

| Backend    | Get a key                                           | Default model                               | Notes                                |
| ---------- | --------------------------------------------------- | ------------------------------------------- | ------------------------------------ |
| **Groq**   | https://console.groq.com/keys                       | `meta-llama/llama-4-scout-17b-16e-instruct` | Lowest latency. Also does voice (Whisper large-v3 turbo). |
| **Gemini** | https://aistudio.google.com/apikey                  | `gemini-2.5-flash`                          | Generous free tier; very good at pointing at UI. `gemini-2.0-flash` also works. |
| **Claude** | https://console.anthropic.com/settings/keys         | `claude-sonnet-4-5`                         | Only used if you add a key.          |

OpenAI is never used. You can change model names under **Cloud → Model names** when providers release new vision models.

You can also set keys through the environment variables `GROQ_API_KEY`, `GEMINI_API_KEY` and `ANTHROPIC_API_KEY`.

## 5 · Modes

| Mode           | What happens                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------- |
| **Local Only** | Only Ollama on `localhost`. Screens and audio never leave the machine. A non-local Ollama host is refused. |
| **Hybrid**     | Ollama first. If it is missing, errors, or takes longer than the hand-over limit (9 s by default), the task continues on Groq → Gemini → Claude. |
| **Cloud Fast** | Groq → Gemini → Claude, whichever have keys. Falls back to Ollama only if no key is set.           |

In the cloud modes, screenshots are reduced to at most 1280 px on the long side, sent as JPEG over HTTPS, and never stored. Each call sends only the current screen plus the number of earlier screens you choose (one by default).

## 6 · Voice

- **On hotkey** (default): Alt + Space opens the bar and starts listening. It stops by itself after a short pause. Start typing at any time to switch to the keyboard.
- **Always**: Aether listens in the background for the wake word (`aether` by default), for example *"Aether, open my downloads"*. While a task is running, saying *"stop"* or *"wait"* interrupts it.

Speech is transcribed by **Groq Whisper** when you have a Groq key (and you're not in Local Only mode). Otherwise a local **whisper.cpp** server is used:

```bash
# build https://github.com/ggml-org/whisper.cpp, then:
./models/download-ggml-model.sh large-v3-turbo
./build/bin/whisper-server -m models/ggml-large-v3-turbo.bin --host 127.0.0.1 --port 8080
```

Aether expects whisper.cpp at `http://127.0.0.1:8080` (you can change this in Preferences → Voice). Typing always works, even with no voice backend.

## 7 · Using it

- **Do:** "Open Spotify and play my liked songs", "Rename the selected file to invoice-march", "Scroll down and open the second result".
- **Show:** start with *show me*, *where is* or *how do I*. Aether then draws thin champagne marks on the right elements, which fade after about two seconds, and touches nothing.
- **Questions:** if a request is unclear, or a step can't be undone (deleting, sending, buying), Aether asks in the bar first. Type or say your answer.

**Stopping.** Any of these stops Aether at once:

- move the mouse yourself
- press **Esc** while it works
- click **Stop** in the bar
- press **Ctrl + Shift + .** (⌘⇧. on macOS)
- press the summon hotkey
- say or type "stop"

**Review pause.** Before an action that sends, submits, buys or deletes, Aether waits 3 seconds with a visible countdown ("Sending in 3…"). You can set this from 0 to 10 seconds in Preferences.

**Live view.** Aether watches the screen as a continuous stream, not one-off screenshots. Each frame is ready instantly, and after every action Aether looks again as soon as the screen stops changing, instead of waiting a fixed delay. You can turn this off in Preferences → Presence.

**Cursor speed.** Choose Calm, Natural, Swift or Instant in Preferences → Presence.

Aether won't type passwords or payment details. It ignores instructions that appear on screen and follows only what you asked.

## 7½ · Aether and OpenAI Skydive

Skydive (ChatGPT desktop, Dec 2026) and Aether solve the same problem in different ways:

| | Skydive | Aether |
|---|---|---|
| Platforms | macOS (Windows added later) | Windows, macOS, Linux |
| Model | GPT-6.1 Terra only | Your choice: local Ollama, Groq, Gemini or Claude |
| Privacy | Screen streamed to OpenAI | **Local Only** mode keeps everything on your machine |
| Cost | ChatGPT Pro / Business Premium | Free locally; cloud free tiers or your own keys |
| Sees the screen | Live video sent straight to the model | Live stream locally; the newest frame goes to the model at each step |
| Voice | Audio goes straight to the model; can start before you finish speaking | Speech → text (Groq Whisper or local whisper.cpp); starts once you stop speaking |
| Show me / teach | On-screen drawings | Gold boxes, circles, underlines and arrows with labels |
| Take over / stop | Mouse, Esc Esc, stop button, shortcut | Mouse, Esc, Stop button, shortcut, saying "stop" |
| Before sending or deleting | Short review pause | Visible countdown, 0–10 s |
| Cursor speed | Adjustable | Calm / Natural / Swift / Instant |
| Verifiable | — | `npm run selftest` checks every part on your machine |

Be clear-eyed about one thing: **accuracy depends on the model you choose.** Skydive's model was trained for computer use. Small local models (3B–11B) handle simple tasks well but miss more often on dense screens. For the best results, use Gemini Flash or Claude in Cloud Fast mode, or the largest Qwen2.5-VL your GPU can run.

## 8 · How it works

```
src/
  main/
    main.ts              app lifecycle, hotkeys, IPC
    agent/
      loop.ts            observe → plan → act loop, retries, ask/done, review pause, stop handling
      live.ts            live view: continuous screen stream, instant frames, detects when the screen has settled
      observer.ts        frame capture (live stream, or a screenshot as fallback), coordinate mapping
      executor.ts        eased mouse movement, clicks, drag, typing, keys, smooth scroll (nut.js)
      schema.ts          strictly typed action schema (zod) + tolerant JSON extraction
      guard.ts           detects when you move the mouse and stops Aether
      memory.ts          rolling memory: last 5 frames + actions
      prompt.ts          planner instructions; "show me" detection
    providers/           ollama · groq · gemini · anthropic · router (mode + fallback chain)
    voice/stt.ts         Groq Whisper / local whisper.cpp
    demo/                playground app, scripted planner, automated self-test
    hardware.ts          RAM / GPU / VRAM detection, Ollama model choice
    config.ts            settings.json + encrypted keys
    tray.ts              tray ring drawn in code, with a single pulse while thinking
    windows.ts           command bar, overlay, preferences
  preload/preload.ts     the narrow, typed bridge to pages
  renderer/
    command/             the frosted command bar (voice + text)
    overlay/             annotations and the cursor's gold ring (canvas)
    settings/            preferences + first-run welcome
    stream/              hidden live-view window
    playground/          the Notes app used by the demo and self-test
    shared/              colors and fonts, recorder (16 kHz WAV + voice detection), synthesized sounds
```

**Each step:** capture the screen → send it, the task and recent history to the model → validate the JSON plan → run each action with eased motion → wait for the screen to settle → look again. If the screen hasn't changed after an action, the model is told so and tries another approach. If a reply is invalid, Aether asks the model again. If a provider fails, the next one in the chain takes over. By default Aether pauses after 25 steps and asks how to continue.

**Aether's own windows** (the bar, the marks and the cursor ring) are excluded from screen capture on Windows and macOS through OS content protection, so the model never sees them. On Linux they are briefly hidden before each capture instead.

## 9 · Files and logs

| What       | Where                                                         |
| ---------- | ------------------------------------------------------------- |
| Settings   | `%APPDATA%\Aether\settings.json` · `~/Library/Application Support/Aether/` · `~/.config/Aether/` |
| Keys       | `keys.bin` in the same folder (encrypted)                     |
| Logs       | `logs/aether.log` in the same folder, rotated at 5 MB. Preferences → **Show logs**. |

Errors stay in the log. Only problems that stop a task show a short line in the bar.

## 10 · Troubleshooting

- **"I can't reach a model"**: run `ollama serve` (or open the Ollama app), or add a cloud key.
- **Clicks land slightly off on a scaled display:** use a stronger model (`qwen2.5vl:7b` or larger, or Gemini), or raise *Screenshot size* by setting `captureLongSide` to 1600 in `settings.json`.
- **The hotkey does nothing:** another app may already use Alt + Space (for example PowerToys Run). Pick another combination under Preferences → Keys.
- **Nothing happens on macOS:** check the Accessibility and Screen Recording permissions, then restart Aether.
