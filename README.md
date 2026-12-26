<p align="center">
  <img src="docs/header.svg" width="100%" alt="Blurt. Hold. Speak. Release. Speech becomes text in the field you are in. Runs on your computer, nothing is sent anywhere. For Chrome, Edge and Firefox.">
</p>

# Blurt

Hold a button or a key, speak English, let go: the text is typed into the field you were in. All
speech recognition runs on your own computer; no audio and no text is sent anywhere.

Blurt is a browser extension for Chrome, Edge and Firefox. The project also contains a plain test
page and an evaluation script, which were used to choose the speech model on measurements.

Created by **Rene Radojcic**. Blurt's own code is under the MIT licence ([LICENSE](LICENSE)). The
software by other people that Blurt contains or is built with is listed, with its licences, in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and, for programs, in [sbom.cdx.json](sbom.cdx.json).

**Other add-ons use Blurt too.** Blurt can lend its microphone button to another add-on, which then
gets dictation in its own pages without carrying a speech engine itself.
[SiteJanitor](https://github.com/matrx2000/SiteJanitor), a browser add-on by the same author, does
this in its side panel (see "In SiteJanitor's panel" below; how to add another add-on is under
"For development").

**Status:** Phase 2 of 3. The extension and its diary work, and the licences of everything inside
are listed and go with the extension; the packaged build and the last checks belong to Phase 3.

## Using it

- Click into a text field. A small microphone button appears at its edge.
- **Hold** the button and speak, let go when done. Or **click** it shortly to switch recording on,
  and click again to switch it off.
- The same with the keyboard: hold `F8` (or tap it to switch on and off).
- `Esc` throws the recording away.
- `Shift+F8` shows or hides the buttons on all pages.

Both keys can be changed or removed in the settings. There you also choose between hold, click, or
both; pick the microphone and the model; list words Blurt should prefer ("My words", below); and list
sites where Blurt should stay off. In Chrome and
Edge the Blurt icon in the toolbar opens the settings.

**In Firefox, Blurt has a side panel, and it must be open** in the window you dictate in. The Blurt
icon in the toolbar shows and hides it; its **Settings** button opens the settings. The panel shows
what Blurt is doing ("Listening…", then the text). Why: Firefox gives an add-on the microphone only
from something you can see (details under "What was measured").

**In SiteJanitor's panel (Firefox).** A browser never lets one add-on put its button into another
add-on's pages, and Firefox shows one side panel per window, so Blurt's panel is closed while
SiteJanitor's is open. For that, SiteJanitor shows a small page of Blurt's inside its own panel:
the same microphone button, on whichever text box of the panel has the cursor, with the same keys.
While SiteJanitor's panel is open, that button also does the listening for web pages in the window,
so dictation carries on everywhere. The first time, SiteJanitor opens a page of its own in a tab
where Firefox asks whether *SiteJanitor* may use the microphone: allow it and leave "Remember this
decision" ticked (why: see "What was measured"). The
speech model is loaded at the first press there, not when the panel opens.

**My words: names and terms Blurt gets wrong.** If Blurt keeps writing "Creation" when you say
"Croatia", open the settings and put the word into **My words**, one word or name per line, written
the way you want it (`Croatia`, `Zagreb`, a colleague's name, a product). From your next dictation
on, the speech model prefers these words when it hears something like them. Nothing is replaced
afterwards and nothing is retrained: the model is leaned towards the list while it listens.

- Up to 100 entries of up to 60 characters. Keep the list short: the model's makers write that a
  long list costs accuracy on all the words that are not in it.
- The spelling and capitals you type are the ones you get.
- Only the two **Streaming** models can do this. With the Base model the list is ignored, and the
  settings say so.
- It helps with words the model hardly knows, and less with a word it knows well but hears as
  another common word. What it did in tests is under "What was measured".

Recording always ends when you leave the field, switch tab or window, or after two minutes. Text is
never put into password fields, never into a different field than the one you were in (if that one
is gone, the text is shown for copying), and Blurt never presses Enter or submits a form.

## Diary: talking for a long time

For getting thoughts out instead of filling a text field, Blurt has a diary page inside the
extension.

- **Start it:** in Firefox press **Start a diary note** in the Blurt side panel; the diary page
  opens and records. In Chrome and Edge open the settings and follow **Open the Blurt Diary**, then
  press **Start recording** there.
- **Talk.** There is no time limit. The text appears while you speak; a pause of two seconds or
  more starts a new paragraph. Press **Stop recording** and the text is added to the note.
- **Notes:** a list on the left with search; each note has a title and can be typed in and
  corrected like any text. Recording again adds to the note that is open.
- **Keeping them:** notes live only in that tab's memory. Nothing is stored in the browser.
  **Download .md** (or `Ctrl+S`) saves the open note as a markdown file through the browser's
  normal download; **Download all** saves every note in one file. Where the file lands is the
  browser's download folder, or wherever you choose if your browser asks.
- **Before the tab closes:** notes that were not downloaded are marked with a dot, a notice at the
  top counts them, and the tab's title shows the number. Closing the tab then brings the browser's
  own "leave this page?" question.

What you should know about that last point: a page cannot word that question itself, browsers only
show it for a page you clicked or typed in at least once, and "downloaded" means the file was
handed to the browser (a page is not told if you cancel a save box). Closing the whole browser or
a crash loses notes that were not downloaded.

Picking a folder of your own for the notes is not offered: Firefox (162) gives add-ons no folder
picker, so this would have needed a helper program outside the browser.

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

The Blurt side panel opens by itself. Firefox removes an add-on loaded like this when it closes. To
keep it, it must be signed.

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

In Firefox, leave "Remember this decision" ticked when it asks about the microphone. Without it the
permission only holds for the settings tab, and the side panel, which does the recording, does not
get it. The settings page notices this and says so.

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

**Firefox needs the side panel, and why.** Chrome and Edge offer extensions a hidden page that may
use the microphone. Firefox has nothing like it. Tried in Firefox 162, each with the microphone
permission already on record for the extension:

| Where the microphone was opened from | Result |
|---|---|
| The extension's hidden background page | Refused ("not allowed in the current context") |
| An extension page in a tab that is not in front | Firefox holds the request back until that tab is in front |
| An extension frame placed inside the web page | Firefox asks for every website, and a yes gives that website the microphone |
| The extension's side panel | Opens without a question, whichever tab of that window is in front |

So in Firefox the side panel holds the microphone and the model. Each browser window has its own
panel, and with it its own copy of the model in memory.

**Inside SiteJanitor's panel (Firefox 162, both add-ons loaded from their folders).** Blurt's
button page is shown there in a frame. What was found:

| Question | Result |
|---|---|
| Does the frame see the downloaded model and Blurt's settings? | Yes, both. |
| Microphone, with the permission on record for Blurt only | Never opens, and Firefox shows no question: the request waits for ever. |
| Microphone, with the permission on record for SiteJanitor | Opens without a question. Firefox decides by the page around the frame. |
| Do messages from Blurt's background reach the frame? | No. The frame keeps a direct line (a port) to the background instead, and connects again when the background, which Firefox stops after a while, is needed. |

So SiteJanitor asks for the microphone once ("Allow SiteJanitor to use your microphone?",
"Remember this decision" is ticked) and lets go of it at once; the listening happens in Blurt's
frame. It asks on a page of its own in a tab: asked from its side panel, the question appeared in
the test browser while a SiteJanitor page was the tab in front, but not for a person with an
ordinary website in front, where the button only blinked. The frame never asks for the microphone before the permission is on record, because that
request would hang.

Tried there, with a recording in place of Firefox's stand-in microphone (which is only a tone):
the key held, the key tapped, `Esc`, the mouse held on the button, click to start and click to
stop, text put in at the cursor in the middle of other text, and a text box that disappeared while
recording (the words were offered for copying and no other box was changed). Dictation from a web
page worked through the frame too, also after Firefox had stopped Blurt's background. The wait
after letting go **in the middle of a word** was 734 to 816 ms in eight dictations (median 759 ms,
Small Streaming, one thread); when the sentence was finished before letting go, the text was there
after 9 to 18 ms. Not tried there: a real voice.

Also tried: a website with the button page in a frame, and an add-on that is not on Blurt's list.
Neither got the page to load, and the add-on got no answer from Blurt.

### My words

The engine has a call for this (`setKeyterms` in `@moonshine-ai/moonshine-wasm` 0.1.6, documented
there for the streaming models only); Blurt hands it the list before each recording. Measured on
this desktop with `npm run evaluate -- --words …`, on recordings made with Windows' two built-in
voices, so **not with a person's voice**:

| Recordings | Model | Without the list | With the list |
|---|---|---|---|
| 6 sentences with names the model hardly knows (Dnevnik, Poslovni, Jutarnji, Ollama, Qwen, Zagreb, Dubrovnik, Rijeka), 50 words | Small Streaming | 26.0 % wrong (13 words) | 10.0 % (5 words) |
| the same | Medium Streaming | 10.0 % (5 words) | 2.0 % (1 word) |
| the 12 ordinary phrases in `eval/smoke`, 151 words, with the same nine-word list | Small Streaming | 2.0 % (3 words) | 2.0 % (3 words) |

Examples (Small Streaming): "The portals are Dean Ebnic. Passe-loveny and Jutarnjie." became "The
portals are Dnevnik, Poslovni and Jutarnji."; "Ask Alameda to load the Quinn model" stayed wrong
("Ask Alameda to load the QUIN model."), while Medium Streaming with the list wrote "Ask Ollama to
load the Qwen model". The wait after letting go did not change measurably. The list of nine words
did not make the ordinary phrases worse; longer lists were not measured.

"Croatia" itself was written correctly by both streaming models in 8 synthetic sentences even
without the list; the one change was "Croatian" becoming "Croatia" with it. Whether the list cures
"Creation" for a particular voice is therefore **not shown** by these recordings; it has to be
tried with that voice.

In the Firefox build with a recording played into the microphone (a test copy of the build), the
settings page's test box got "…Passe-loveny…" without the list, "…Poslovni…" with it, the first
again after emptying the list, and "…Poslovni…" after the list was typed in again and the page
reloaded. Not run: Chrome and Edge, the button inside SiteJanitor's panel (it passes the list the
same way), and the Base model in the browser (in `npm run evaluate` it ran with a list set and
ignored it).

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

In Firefox the extension was run by the test programs with Firefox's stand-in microphone, which is
a tone, and with Firefox's normal permission rules: the panel opens on install, the microphone
question is remembered, the panel opens the microphone, the sound reaches the engine, and a closed
panel gives a clear message on the page. Dictating real words in Firefox was tried by hand and
works; it has not been timed there. In Edge a dictation gave the same text as in Chromium.

### Long recordings

One recording of ten minutes (the twelve phrases with pauses, repeated; Small Streaming, all
threads, run outside the browser): 1271 words spoken, 1271 written, none lost or doubled, 25
replaced (2 %, the same kind of slips as in the short phrases). The engine needed about a fifth of
real time. Its memory grew from 637 to 763 MB in the first two minutes and stayed there; to keep
it there, the diary gives the engine a fresh start at a pause every two minutes. In Chromium, a
40-second diary recording showed the text growing while speaking and was finished 136 ms after
Stop. Longer than ten minutes, and long recordings on Firefox's single thread, are not measured.

### What goes over the network

Checked by sending all of the browser's connections through a logging proxy:

- while downloading a model: one connection, to `download.moonshine.ai`
- before that, and during three dictations: none
- with the network cut off after the download: dictation still works, and nothing is attempted

## Where the model files are, and removing them

A downloaded model is kept in the browser's own storage for the extension, inside your browser
profile folder; each browser has its own copy. Found by looking:

- Firefox: `%APPDATA%\Mozilla\Firefox\Profiles\<profile>\storage\default\moz-extension+++<id>\cache`
- Chromium (Chrome, Edge): `<profile>\Default\Service Worker\CacheStorage\…`

**Delete** next to a model in the settings removes it. Removing the extension removes its models
too: tested in Firefox (the storage folder was gone right after) and in Chromium (the profile went
from 171 MB back to 6 MB). One exception, also tested: an add-on loaded temporarily in Firefox
through `about:debugging` keeps its model when Firefox closes, so after loading it again nothing
has to be downloaded; press **Remove** there to get rid of the add-on and its model.

The 610 MB in the project's `models` folder are a separate copy for the test page and the
evaluation; the extension does not use it.

## Permissions, and why each is there

| Permission | Why |
|---|---|
| Run on all pages (`<all_urls>` content script) | The button and the keys must be there wherever a text field is. The script only looks at the field you focus; it reads nothing else from the page. |
| `storage` | Your settings and the list of the last dictations' timings (no text is stored). |
| `offscreen` (Chrome, Edge) | A hidden page holds the microphone and the model; Chrome's background script is not allowed to. |
| Side panel (Firefox) | Holds the microphone and the model there; needs no permission of its own. |
| `https://download.moonshine.ai/*` | Downloading the model files. Nothing else is ever fetched. |
| Microphone | Asked by the browser on the settings page. Open only while you dictate. |
| One page open to one other add-on (Firefox: `web_accessible_resources`) | `embed.html`, the microphone button, may be shown by the add-ons named in `src/ext/embed-protocol.ts` (SiteJanitor) inside their own pages. No website and no other add-on can load it, and Blurt's background answers only those add-ons. What you say there goes to that add-on's text box, as text. |

## For development

```
npm run models      downloads the three models (about 610 MB) into models/ and verifies them
npm run dev         the test page, at http://localhost:5173
npm run evaluate    word error rate and wait for every model, on the recordings in eval/recordings/
```

To let another add-on show the microphone button in its own pages (Firefox), add its add-on id to
`EMBEDDERS` in `src/ext/embed-protocol.ts` and build again. That file also describes the messages
the two exchange. `src/ext/embed.ts` is the button's page.

For `npm run evaluate`, put WAV files into `eval/recordings/` and next to each a text file with the
same name holding exactly what was said (`01.wav`, `01.txt`, …). Results are printed and saved
under `eval/results/`. Options (after `--`): `--models medium-streaming,small-streaming`,
`--threads 4`, `--pace fast`, `--dir eval/smoke`, `--words "Croatia,Zagreb"` (a list of words to
prefer, as "My words" in the settings gives the engine). `eval/smoke/` holds the twelve synthetic phrases;
they show that everything works and give timings, but say nothing reliable about accuracy on a
person's voice.

| Command | What it does |
|---|---|
| `npm run build:ext` | Type check, then build the extension into `dist/chrome` and `dist/firefox`, each with `LICENSE.txt` and `THIRD-PARTY-NOTICES.txt` |
| `npm run build:ext -- --bundle-models=small-streaming` | The same, with that model packed in (nothing to download) |
| `npm run sbom` | Writes `sbom.cdx.json` and `THIRD-PARTY-NOTICES.md` again; run it after changing a dependency (`-- --check` only says whether they are up to date) |
| `npm test` | Unit tests: sample-rate conversion, WAV reading, word error scoring, hotkeys, off-sites list, the list of words to prefer, spacing, paragraphs, diary notes and their file names, the build step below, the SBOM and notices being up to date |
| `npm run check` | Type check (TypeScript, strict) |
| `npm run build` | Type check and production build of the test page into `dist/page` |
| `npm run preview` | Serves that build at http://localhost:4173 |

| Folder | Contents |
|---|---|
| `src/engine/` | The `SpeechEngine` interface every model sits behind, the Moonshine engine, the model list, the rules for the list of words to prefer |
| `src/audio/` | Microphone capture (audio thread), conversion to 16 kHz mono, WAV reading |
| `src/worker/` | The speech worker (the model runs here, off the page's thread) and the page's handle on it |
| `src/ext/` | The extension: the script in web pages (button, keys, typing the text in), the background scripts, the part that holds microphone and model (a hidden page in Chrome and Edge, the side panel in Firefox), the settings page, the diary page |
| `src/page/` | The test page |
| `src/eval/` | Word error rate, median, percentiles |
| `scripts/` | Model download, evaluation, extension build, SBOM and notices |
| `models.json` | Every model file with the exact address it came from, its size and SHA-256 |
| `third-party/` | `components.json`: who made Blurt and what is compiled into the speech engine; `licenses/`: the licence texts, copied from each project |
| `sbom.cdx.json`, `THIRD-PARTY-NOTICES.md` | The list of everything used, for programs and for people; written by `npm run sbom` |

Everything the extension runs is inside its folder; only model files are downloaded, as data, from
the exact addresses in `models.json`, and each is checked against its SHA-256 before it is stored
and again before it is used.

**One change to third-party code.** The engine's loader script builds two small functions from text
while it starts (`new Function`). Browsers forbid that inside extensions. The build replaces those
two places with ordinary functions that do the same steps (`scripts/no-text-code.ts`); the engine's
WebAssembly file is untouched. If a later engine version words those places differently, the build
stops instead of producing something that fails.

## Third-party software

Everything Blurt contains or is built with, and under which licence:

- [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md): the list for people, with every licence text.
  A copy goes into the built extension, and the settings page links to it under **About Blurt**.
- [sbom.cdx.json](sbom.cdx.json): the same list for programs, a software bill of materials in the
  CycloneDX 1.6 format, with versions, checksums and what depends on what.

Both are written by `npm run sbom` from `package-lock.json`, `models.json` and
`third-party/components.json`; a test fails when they no longer match. In short:

| What | Version | Licence | Where it ends up |
|---|---|---|---|
| @moonshine-ai/moonshine-wasm | 0.1.6 | MIT | Speech engine (WebAssembly), in the extension |
| Compiled into the engine: ONNX Runtime | 1.23.2 | MIT | in the extension |
| Compiled into the engine: Eigen | 3.4.0 | MPL-2.0 | in the extension |
| Compiled into the engine: kaldi-native-fbank | 1.22.3 | Apache-2.0 | in the extension |
| Compiled into the engine: KISS FFT | 131.1.0 | BSD-3-Clause | in the extension |
| Compiled into the engine: nlohmann/json | 3.11.3 | MIT | in the extension |
| Compiled into the engine: UTF8-CPP | | BSL-1.0 | in the extension |
| Compiled into the engine: utf8proc | 2.9.0 | MIT and Unicode data licence | in the extension |
| Compiled into the engine: cpp-annote, with pyannote community-1 data | | MIT; data CC-BY-4.0 | in the extension (not used by Blurt) |
| Compiled into the engine: Silero VAD model | | MIT | in the extension |
| Compiled into the engine: Emscripten's library code (musl, LLVM libc++) | 4.0.8 | MIT or NCSA; MIT; Apache-2.0 with LLVM exception | in the extension |
| What ONNX Runtime is built from: Abseil, Protocol Buffers, FlatBuffers, Microsoft GSL, SafeInt, ONNX, date, Boost.Mp11, RE2 | see the notices | Apache-2.0, BSD-3-Clause, MIT, BSL-1.0 | in the extension, as far as the engine's build kept them |
| Moonshine speech models (Base, Small Streaming, Medium Streaming; English) | | MIT | downloaded by each person, not in the extension |
| vite | 8.4.6 | MIT | Development server and build; a few lines of helper code are in the extension |
| typescript | 7.1.2 | Apache-2.0 | Type checking (not shipped) |
| @types/node | 26.6.12 | MIT | Types for the scripts (not shipped) |

What is inside the engine was read from the engine's own source at version 0.1.6 and from names
found in its WebAssembly file; the notices say for each part how it is known. When the engine is
updated, `npm run sbom` stops until `third-party/components.json` has been checked against the
new version.

Not established: the terms under which recordings made with Windows' built-in voices (the twelve
phrases in `eval/smoke`) may be passed on. They are test material and not part of the extension.

## Author and licence

Blurt was created by Rene Radojcic.

Copyright (c) 2026 Rene Radojcic. Blurt's own code is released under the MIT licence; see
[LICENSE](LICENSE). The parts made by others keep their own licences; see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
