# Robby

A face, voice, ears and eyes for Claude, for any old laptop with a browser.

Open the page and the whole screen becomes a face. Talk to it and Claude answers out loud, with expressions to match. Turn its eyes on and it follows you around the room and can see what you're showing it. Point a Claude Code session on another machine at it and the face shows what that session is doing, tells you when it's done, and passes on what you say.

![states](docs/states.svg)

The colour says what it's doing. The eyes, brows and mouth say how it feels about it.

## Try it

You need [Node](https://nodejs.org) 18 or newer. There is nothing to install.

```
git clone https://github.com/drandyhaas/robby
cd robby
node hub/server.js
```

Open http://localhost:4747 in Chrome or Edge, and tap the face to wake it.

The hub picks a brain by itself:

| Brain | When | Cost |
|---|---|---|
| `claude-code` | Claude Code is installed and signed in | Counts toward your Claude plan's limits |
| `api` | `ANTHROPIC_API_KEY` is set | Billed to that key |
| `demo` | neither | Free. The replies are scripted |

Choose one with `--brain api`, pick a model with `--model`, and let the Claude Code brain use tools with `--tools "WebSearch"`. `--help` lists the rest.

To make it the only thing on the laptop: `google-chrome --app=http://localhost:4747 --start-fullscreen`

## Connect a Claude Code session on another machine

The hub answers only the laptop it runs on. The safest way in from elsewhere is a tunnel, run on the laptop:

```
ssh -R 4747:localhost:4747 other-machine
```

On a home network you trust, `node hub/server.js --lan` works too, but it is plain HTTP: anyone on that network could read the traffic.

Then, on the other machine, run the `connect` line that the hub printed. It does two separate things:

1. **React.** Adds web hooks to `~/.claude/settings.json`. The face now shows every session's state, and what you say reaches a session at its next step. `--remove` undoes it.
2. **Talk back** (optional). Adds a small MCP server so a session can speak, change expression and look through the webcam, and so you can wake an idle session by voice. This needs Claude Code's channels, which are a preview, so sessions have to be started with `--dangerously-load-development-channels server:robby`.

Tap a session on the face to talk to it. Tap it again to go back to talking to Claude on the laptop.

## Privacy

- The camera is off until you turn it on. Following you around happens on the laptop. A photo leaves only when you say something, or when a connected session asks to look, and **the face blinks every time it takes one**.
- Your browser may send microphone audio to its maker to turn it into text. Settings can switch that to on-device in recent Chrome, Edge and Firefox.
- Approving a command is always a tap on the screen, never a spoken yes.
- A session that hears you can act on it, within that session's own permission settings. Speech recognition mishears, so be careful pairing it with sessions that skip permission prompts.

## What's here

```
web/      the page: face.js draws, senses.js hears, speaks and sees, brains.js asks Claude
hub/      the server: brains, sessions, access
bridge/   runs on the other machine: connect.js once, bridge.js beside each session
docs/     DESIGN.md explains the choices and what's next
test/     npm test
```
