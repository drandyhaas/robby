# Design

## The idea in one picture

```
 old laptop                                            another machine
 ┌──────────────────────────┐                          ┌─────────────────────────┐
 │ browser: the face        │                          │ Claude Code session     │
 │  mic -> text             │   events   ┌──────────┐  │                         │
 │  text -> voice           │ <--------- │          │ <── web hooks: what it's   │
 │  webcam -> photo, gaze   │ ---------> │   hub    │  │   doing                 │
 │  face: colour + feeling  │  words     │          │ <─> bridge (MCP): say,     │
 └──────────────────────────┘            └────┬─────┘  │   look, hear, approve   │
                                              │        └─────────────────────────┘
                                         Claude (API or
                                         Claude Code)
```

The face is a web page because that is the one thing every old laptop can run. The hub is one Node process with no dependencies, so there is nothing to build or keep updated.

The same `web/` folder also runs with no hub at all, hosted as an artifact on claude.ai. There it asks Claude on your plan, speaks in a Claude voice, and uses claude.ai's dictation. It can't reach Claude Code sessions, because hosted pages may not connect to other machines.

## Choices

**Colour for activity, features for emotion.** They are separate channels, so "working, and worried about it" is a state the face can show. Colour carries across a room when the features don't. Every state also has a word on screen, since colour alone isn't enough for everyone.

**Feelings travel inside the text.** Claude writes `[curious] What's that?` and the page turns the tag into an expression, timed to the sentence being spoken. A tool call per expression would be slower and wouldn't work the same way in every brain.

**The mouth is driven by spelling.** Browsers don't let a page hear their own speech engine, so lip shapes come from the letters, corrected by word timing where the engine reports it. It works with every voice, including muted.

**Take turns, for now.** Robby stops listening while he talks, because a laptop's microphone hears its own speakers. Tap to interrupt. Interrupting by voice needs echo cancellation we can control, so it waits for our own speech recognition.

**One photo per thing you say, not a video feed.** A 640-pixel frame costs roughly 400 tokens. Old photos are dropped from the history. Following you with his eyes is done locally on a 48x36 image.

**The blink is the shutter.** You can always tell when he looked.

**Hooks first, bridge second.** Hooks are a stable part of Claude Code and need nothing installed on the other machine, but they can only answer when Claude Code calls. The bridge can speak up at any time, but depends on channels, which are a preview. Each works without the other.

**A tap to approve.** Speech recognition isn't reliable enough to turn a cough into permission to delete files.

## Limits worth knowing

- Browsers allow the camera and microphone only on `localhost` or HTTPS. That's why the hub normally runs on the laptop. If the laptop can't run Node, run the hub elsewhere and bring it over with `ssh -L 4747:localhost:4747 that-machine`.
- The Claude phone app gives pages no microphone or live camera. There, Eyes takes a photo with the phone's own camera, and the keyboard's mic key does the listening.
- Claude Code needs 4 GB of memory and Windows 10 (1809), macOS 13, Ubuntu 20.04 or newer. On anything older, use the `api` brain, or put a light Linux on it.
- Session start can't trigger a web hook, so a session without the bridge appears at its first prompt.
- If the laptop is off and reached with `--lan`, each hook can wait up to its two-second timeout. Through a tunnel it fails at once.
- Two sessions in the same folder on the same machine are told apart only if Claude Code gives the bridge its session id.

## Next

1. Live with it on the real laptop: which voices are bearable, how long the pauses feel, whether the pause length (1.1 s) suits how you talk.
2. Better hearing: whisper.cpp behind the hub, so it's private, works in every browser, and allows interrupting by voice.
3. Better voice: Piper behind the hub, same reason.
4. Notice things: someone arriving, or something being held up, without being asked.
5. Remember people and conversations between runs, if wanted.

## Open questions

- Should Robby on the laptop be able to *do* things (search the web, run commands), or only talk?
- When several sessions are busy, should he show the most urgent (now), or cycle?
- How chatty should he be about other sessions: only when finished or stuck (now), or a running commentary?
