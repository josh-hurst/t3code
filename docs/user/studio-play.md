# Studio Play

Play a Roblox Studio playtest of your game on your phone or in another browser while Roblox Studio runs on your Mac. The game streams live from the Mac, and your touches go back into the running playtest.

## What you need

- T3 Code running on a Mac with Roblox Studio open on your game's place.
- A project that is a Roblox game repo (it has a `default.project.json`), with `rbx-studio` installed on that Mac.

When a thread's project can be played, the phone shows a game controller button above the composer, and the right panel's **+** menu lists **Studio playtest**.

## Start a playtest

- **Phone**: open a thread in the game's project and tap the game controller button. The game fills the screen in landscape. Tap **×** in the corner to stop.
- **Desktop or browser**: choose **+ → Studio playtest** in the right panel and press **Start playtest**, or run **Start Studio playtest** from the command palette. Click the game to send keyboard keys to it. **Stop** ends the playtest, and so does closing the tab.

The stats button in the corner shows frame rate, how old each frame is when it leaves the Mac, and the round trip to the Mac.

## Good to know

- **The Mac must be unlocked and awake.** A playtest cannot start while the screen is locked.
- **Roblox Studio comes to the front on the Mac while you play.** Studio only runs at full frame rate when it is the active app; your previous app comes back when you stop.
- **The game gets one touch at a time.** Roblox Studio accepts a single touch, so a second finger takes over from the first, and the first carries on when the second lifts. Roblox's standard thumbstick and jump button are the exception: with those you can move with one thumb and look around with the other. A game with its own on-screen controls cannot move and aim at the same moment.
- **Agents leave your playtest alone.** An agent that wants Roblox Studio is turned away until you stop, and a playtest you start while an agent holds Studio waits for the agent to finish.
- **It stops by itself.** If you leave the playtest and do not come back within a minute, it stops. Coming back sooner picks up where you left off.
- **No sound yet.** Only the picture is streamed.
- **One playtest at a time.** Stop a playtest in one project before starting one in another.
