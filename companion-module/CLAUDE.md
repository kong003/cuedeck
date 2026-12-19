# companion-module: notes for Claude

Bitfocus Companion module that controls CueDeck from a Stream Deck. The app
side is `Sources/CueDeck/RemoteControl.swift` (see the root CLAUDE.md).

## Files

- `main.js`: the module (`InstanceBase` subclass, `runEntrypoint`). Actions
  `go`, `stop`, `pause`, `previous_cue`, `next_cue`; variables `cue_number`, `cue_name`,
  `previous_cue`, `next_cue`, `playing`, `cue_count`; boolean feedbacks
  `playing`, `disconnected`; presets GO / Stop / Pause / Previous Cue / Next Cue (category
  CueDeck) showing the cue names via `$(<label>:var)`.
- `lib/connection.js`: TCP client in plain Node (`net`), reconnects every 2 s,
  parses `STATE {json}` and `ERROR` lines. No Companion dependency, on purpose,
  so it can be tested without npm install.
- `test/connection.test.js`: `npm test` (= `node --test test/connection.test.js`).
  A fake CueDeck server plus a stub of `@companion-module/base` loaded via
  `Module._load`, so it runs without node_modules. Run it after every change.
- `companion/manifest.json`, `companion/HELP.md`: what Companion reads.

## Decisions

- Functions: GO (same as Space in CueDeck), Stop (same as Esc, added in
  1.1.0 / CueDeck 0.10.0), Pause (same as P, pause or resume, added in 1.2.0 /
  CueDeck 0.11.0), Previous Cue and Next Cue. No Restart (owner: not needed). Previous / Next only move the
  selection, nothing starts (owner's decision). They step over cues with
  autostart, like GO does, so GO never starts a cue in the middle of a group.
- Own TCP line protocol instead of OSC or HTTP: one connection carries
  commands and the state (cue names for the buttons) without polling.
- `@companion-module/base` pinned to `~1.10.0` (1.x API with
  `runEntrypoint`). Companion takes the API version of a developer module
  from the installed package: 1.10 runs on Companion 3.4 up to 5.x (5.2 accepts
  1.0 to 1.15 and 2.x). Base 2.x would need Companion 5 and a different API
  (default export, no runEntrypoint), so don't upgrade without a reason.
- Manifest `runtime.type` is `node18`: accepted by Companion 3 and 4, and
  Companion 5 runs node18 modules on Node 22. No `type` field in the manifest
  (that is the base 2.x manifest format).
- Not published to the Companion module store. Two ways to install (README):
  developer module folder, or a package built with
  `npx companion-module-build` (needs `@companion-module/tools` 2.x, installed
  with `npm install --no-save --legacy-peer-deps @companion-module/tools@^2`,
  because tools 3.x expects base 2.x) and imported in Companion › Modules ›
  Import module package. The owner's Mac uses the package (tested on
  Companion 5.1.4, 2026-12-17: connection OK, variables filled, NEXT and PREV
  move the selection). Branch `companion-package` holds
  only the built 1.0.0 (`cuedeck-1.0.0.tgz`, no Stop); 1.1.0 and 1.2.0 have not been built
  yet (the owner's Mac was only a test setup, Companion is not needed there); rebuild and bump `version` in
  package.json and manifest.json for a new one, Companion refuses an existing
  id + version.
- No em dashes in user-facing text (owner's rule for CueDeck).
