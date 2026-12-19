## CueDeck

Controls CueDeck (macOS cue player) from Companion, e.g. with a Stream Deck.

**In CueDeck:** CueDeck › Settings › Remote › turn on *Allow remote control* (port 4710 unless changed).

**In Companion:** enter the IP of the CueDeck Mac and the port. Use `127.0.0.1` if Companion runs on the same Mac.

### Actions
- **GO**: plays the selected cue, exactly like Space in CueDeck.
- **Stop**: stops all cues with their fades, exactly like Esc in CueDeck.
- **Previous Cue / Next Cue**: only move the selection to the previous or next cue that waits for GO. Nothing starts.

### Variables
- `cue_number`, `cue_name`: the selected cue (GO plays it)
- `previous_cue`, `next_cue`: where Previous Cue and Next Cue move to
- `playing`: names of the playing cues
- `cue_count`: number of cues

### Feedbacks
- **A cue is playing**
- **Not connected to CueDeck**

The presets (category CueDeck) have GO, Stop, Previous Cue and Next Cue buttons; GO, Previous and Next show the cue names, GO and Stop light up while a cue plays.
