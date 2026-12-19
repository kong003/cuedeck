# CueDeck module for Bitfocus Companion

Stream Deck buttons for CueDeck: **GO** (like Space), **Stop** (like Esc),
**Pause** (like P), **Previous Cue** and **Next Cue** (they only move the selection). The buttons can show the
selected, previous and next cue.

## Setup

**Easiest:** build a package and import it (no developer folder needed):
```sh
cd cuedeck/companion-module
npm install
npm install --no-save --legacy-peer-deps @companion-module/tools@^2
npx companion-module-build
```
Then Companion › Modules › *Import module package* › `cuedeck-1.2.0.tgz`,
and continue with step 4 below.

**Or as a developer module:**

1. **CueDeck:** CueDeck › Settings › Remote › turn on *Allow remote control*.
   The port is 4710 unless you change it.
2. **Install the module once** (needs Node.js, from nodejs.org):
   ```sh
   cd cuedeck/companion-module
   npm install
   ```
3. **Companion:** open the Companion launcher, click the cog (Advanced
   Settings), under *Developer* choose the folder that **contains**
   `companion-module` (for example the `cuedeck` folder), turn on *Enable
   Developer Modules*, then *Launch GUI*.
4. In Companion › Connections add **CueDeck**. IP: `127.0.0.1` if Companion
   runs on the CueDeck Mac, otherwise the IP of that Mac. Port: 4710.
5. Buttons › Presets › CueDeck: drag GO, Stop, Pause, Previous Cue and Next Cue onto the
   Stream Deck.

If the connection stays red: is *Allow remote control* on, and does the
macOS firewall let CueDeck accept incoming connections?

## Test without Companion

```sh
npm test
```

Or talk to CueDeck directly: `nc 127.0.0.1 4710`, then type `NEXT`, `PREV`
or `GO`.
