# Blurt

Hold a button or a key, speak English, let go: the text is typed into the field you were in. All
speech recognition runs on your own computer; no audio and no text is sent anywhere.

Blurt is a browser extension for Chrome, Edge and Firefox. The project also contains a plain test
page and an evaluation script, which were used to choose the speech model on measurements.

**Status:** Phase 2 of 3. The extension works; the licence page, the packaged build and the last
checks belong to Phase 3.

## Using it

- Click into a text field. A small microphone button appears at its edge.
- **Hold** the button and speak, let go when done. Or **click** it shortly to switch recording on,
  and click again to switch it off.
- The same with the keyboard: hold `F8` (or tap it to switch on and off).
- `Esc` throws the recording away.
- `Shift+F8` shows or hides the buttons on all pages.

Both keys can be changed or removed in the settings (click the Blurt icon in the toolbar). There
you also choose between hold, click, or both; pick the microphone and the model; and list sites
where Blurt should stay off.

Recording always ends when you leave the field, switch tab or window, or after two minutes. Text is
never put into password fields, never into a different field than the one you were in (if that one
is gone, the text is shown for copying), and Blurt never presses Enter or submits a form.

## Build and install

Tested with Node 26 (the scripts are TypeScript files that Node runs directly).

```
npm install
npm run build:ext
```

This writes two folders: `dist/chrome` (for Chrome and Edge) and `dist/firefox`.

### Edge or Chrome

1. Open `edge://extensions` (or `chrome://extensions`).
2. Switch on **Developer mode**.
3. Press **Load unpacked** and choose the folder `dist/chrome`.

The extension stays installed across browser restarts; nothing needs to be signed. Leave the folder
where it is. After building again, press the reload arrow on the extension's card.

### Firefox, to try it out

1. Open `about:debugging#/runtime/this-firefox`.
2. Press **Load Temporary Add-on…** and choose `dist/firefox/manifest.json`.

Firefox removes an add-on loaded like this when it closes. To keep it, it must be signed.

### Firefox, to keep it: signing for your own use

Normal Firefox only installs add-ons that Mozilla has signed. Signing does not make the add-on
public: the "unlisted" channel signs it for you alone and it does not appear on the add-ons site.
What you should know first: the package **is uploaded to Mozilla** for this, and Mozilla may look
at any uploaded add-on later.

1. Register on addons.mozilla.org and create API credentials at
   https://addons.mozilla.org/developers/addon/api/key/ . You get a key (looks like `user:12345:67`)
   and a secret (a long row of letters and digits). Keep the secret to yourself.
2. Build, then sign. In PowerShell:

   ```
   npm run build:ext
   $env:WEB_EXT_API_KEY = "user:12345:67"
   $env:WEB_EXT_API_SECRET = "the secret"
   npx web-ext sign --channel=unlisted --source-dir dist/firefox --artifacts-dir dist/signed
   ```

   `web-ext` is Mozilla's own command-line tool (licence MPL-2.0). `npx` fetches it when needed; it
   is not part of this project and not shipped with the extension.
3. When it has finished, the signed file (`.xpi`) is in `dist/signed`. Mozilla's documentation says
   signing can take up to 24 hours; usually it is done by a machine.
4. In Firefox: menu → **Add-ons and themes** → the cog wheel → **Install Add-on From File…** →
   choose the `.xpi` → **Add**. It is now installed like any other add-on.

For a later version: raise `version` in `package.json` (the add-ons site refuses a version number
it has already signed), build, sign and install again; the settings and the downloaded model stay.

Things that are not settled by the documentation I read, so they may come up:

- Mozilla asks for the readable source code of add-ons whose files went through a bundler or
  minifier, which is the case here. Whether that is demanded for an unlisted add-on is not stated.
  If it is, pack the project folder (without `node_modules`, `dist` and `models`) into a zip file
  and add `--upload-source-code path\to\source.zip` to the command.
- Do not build with `--bundle-models` for signing; the package becomes several hundred megabytes.
  Download the model in the settings page instead.

Without Mozilla at all: Firefox **Developer Edition**, **Nightly** and **ESR** install unsigned
add-ons after `xpinstall.signatures.required` is set to `false` in `about:config`. Normal Firefox
does not.

### First start

The settings page opens by itself after installing. Three steps: allow the microphone, download a
speech model (once; afterwards everything works without internet), try it in the test box.

## What was measured

All on one desktop computer (24 processor threads, no use of the graphics card), with twelve test
phrases of 3.5 to 5.3 seconds spoken by Windows' synthetic voices and played at speaking speed.
"Wait" is the time from letting go to the text being there.

| Where | Model | Wait, median | Wait, 95 of 100 |
|---|---|---|---|
| Chromium, test page | Small Streaming | 128 ms | 161 ms |
| Chromium, test page | Medium Streaming | 242 ms | 321 ms |
| Chromium, test page, held to 4 threads | Small Streaming | 483 ms | 555 ms |
| Chromium, test page, held to 4 threads | Medium Streaming | 1011 ms | 1330 ms |
| Chromium, inside the extension | Small Streaming | about 145 ms (14 dictations of 4.5–5 s in two runs: 129–156 ms, two outliers at 190 and 229 ms) | |
| Firefox, one thread, test page | Small Streaming | 635 ms | 793 ms |
| Firefox, one thread, test page | Base | 423 ms | 493 ms |

Inside the extension nearly all of the wait is the engine's last step; handing the text over and
typing it in takes a few milliseconds. The microphone was open 6 to 11 ms after the press (83 ms
on the very first press).

Not measured yet: a real voice through a real microphone, and a laptop.

**Firefox is slower, and why.** The engine normally spreads its work over several processor
threads that share memory. Firefox does not let extension pages do that, so there the engine does
everything on one thread. It gives the same text, later. The older Base model is the quickest in
Firefox.

### Where typing the text in was tried (Chromium, simulated microphone)

| Works | |
|---|---|
| Plain fields | own test page (input, textarea, rich text, React-controlled input, field inside a frame from another site); Wikipedia search; DuckDuckGo search; GitHub sign-in name field |
| Rich-text and code editors | ProseMirror, Lexical, Slate, CKEditor 5, TinyMCE (editor inside a frame), CodeMirror 6 (demo pages of each) |
| Checked behaviour | undo with `Ctrl+Z` removes the dictated text; a password field stays empty; `Esc` leaves the field untouched; a field that disappears while speaking changes no other field and submits nothing |

| Does not work | |
|---|---|
| Monaco (the editor of VS Code in the browser) | Blurt does not recognise it as a text field and shows the text for copying instead |

Not tried, because they need a signed-in account or their demo page refused the automated browser:
Gmail compose, GitHub comment box, Google Docs (expected not to work: it draws its own text and has
no ordinary text field), Quill, Draft.js.

In Firefox the extension was run with Firefox's stand-in microphone, which is a tone: download,
model loading, microphone and the path back to the field work; words in the Firefox extension still
need a try with a real voice. In Edge a dictation gave the same text as in Chromium.

### What goes over the network

Checked by sending all of the browser's connections through a logging proxy:

- while downloading a model: one connection, to `download.moonshine.ai`
- before that, and during three dictations: none
- with the network cut off after the download: dictation still works, and nothing is attempted

## Permissions, and why each is there

| Permission | Why |
|---|---|
| Run on all pages (`<all_urls>` content script) | The button and the keys must be there wherever a text field is. The script only looks at the field you focus; it reads nothing else from the page. |
| `storage` | Your settings and the list of the last dictations' timings (no text is stored). |
| `offscreen` (Chrome, Edge) | A hidden page holds the microphone and the model; Chrome's background script is not allowed to. |
| `https://download.moonshine.ai/*` | Downloading the model files. Nothing else is ever fetched. |
| Microphone | Asked by the browser on the settings page. Open only while you dictate. |

## For development

```
npm run models      downloads the three models (about 610 MB) into models/ and verifies them
npm run dev         the test page, at http://localhost:5173
npm run evaluate    word error rate and wait for every model, on the recordings in eval/recordings/
```

For `npm run evaluate`, put WAV files into `eval/recordings/` and next to each a text file with the
same name holding exactly what was said (`01.wav`, `01.txt`, …). Results are printed and saved
under `eval/results/`. Options (after `--`): `--models medium-streaming,small-streaming`,
`--threads 4`, `--pace fast`, `--dir eval/smoke`. `eval/smoke/` holds the twelve synthetic phrases;
they show that everything works and give timings, but say nothing reliable about accuracy on a
person's voice.

| Command | What it does |
|---|---|
| `npm run build:ext` | Type check, then build the extension into `dist/chrome` and `dist/firefox` |
| `npm run build:ext -- --bundle-models=small-streaming` | The same, with that model packed in (nothing to download) |
| `npm test` | Unit tests: sample-rate conversion, WAV reading, word error scoring, hotkeys, off-sites list, spacing, the build step below |
| `npm run check` | Type check (TypeScript, strict) |
| `npm run build` | Type check and production build of the test page into `dist/page` |
| `npm run preview` | Serves that build at http://localhost:4173 |

| Folder | Contents |
|---|---|
| `src/engine/` | The `SpeechEngine` interface every model sits behind, the Moonshine engine, the model list |
| `src/audio/` | Microphone capture (audio thread), conversion to 16 kHz mono, WAV reading |
| `src/worker/` | The speech worker (the model runs here, off the page's thread) and the page's handle on it |
| `src/ext/` | The extension: the script in web pages (button, keys, typing the text in), the background script, the page that holds microphone and model, the settings page |
| `src/page/` | The test page |
| `src/eval/` | Word error rate, median, percentiles |
| `scripts/` | Model download, evaluation, extension build |
| `models.json` | Every model file with the exact address it came from, its size and SHA-256 |

Everything the extension runs is inside its folder; only model files are downloaded, as data, from
the exact addresses in `models.json`, and each is checked against its SHA-256 before it is stored
and again before it is used.

**One change to third-party code.** The engine's loader script builds two small functions from text
while it starts (`new Function`). Browsers forbid that inside extensions. The build replaces those
two places with ordinary functions that do the same steps (`scripts/no-text-code.ts`); the engine's
WebAssembly file is untouched. If a later engine version words those places differently, the build
stops instead of producing something that fails.

## Third-party software

| Package | Version | Licence | Used for |
|---|---|---|---|
| @moonshine-ai/moonshine-wasm | 0.1.6 | MIT | Speech engine (WebAssembly), shipped in the extension |
| vite | 8.4.6 | MIT | Development server and build (not shipped) |
| typescript | 7.1.2 | Apache-2.0 | Type checking (not shipped) |
| @types/node | 26.6.12 | MIT | Types for the scripts (not shipped) |

The speech engine contains further libraries: ONNX Runtime (MIT), Eigen (MPL-2.0),
kaldi-native-fbank (Apache-2.0), KISS FFT (BSD-3-Clause), nlohmann/json (MIT), UTF8-CPP (BSL-1.0),
utf8proc (MIT). The Moonshine English and streaming model weights are MIT. The full notices come
with the licence page in Phase 3.
