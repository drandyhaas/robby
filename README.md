# Robby

A small robot body for Claude Code. Any old laptop, tablet or phone becomes his face, voice, ears and eyes. A Claude Code session is his mind.

He listens and looks around, talks with you, and does what you ask with everything Claude Code can do. He's curious, so now and then he explores on his own and asks a question. He's polite first: he can tell when people are talking to each other, waits for a gap, and knows when to keep quiet. His personality and memories are his own, and stay with him whichever Claude session is doing the thinking.

![What the colours mean](docs/states.svg)

The colour of the screen says what he's doing. His eyes, brows and mouth say how he feels about it.

## Start him

On Robby's own computer, with [Node](https://nodejs.org) 18 or newer. There is nothing to install.

```
git clone https://github.com/drandyhaas/robby
node robby/hub/server.js
```

Open http://localhost:4747 in Chrome, Edge or Safari and tap his face. He'll ask for the microphone and camera once.

**Claude Code on the same computer:** nothing more to do. Start him from the folder you want him to work in, or use `--folder`.

**Claude Code on another computer:** the old laptop keeps his memories, and the thinking happens elsewhere, over ssh. You need to be able to `ssh` there without typing a password.

```
node robby/hub/server.js --on you@big-computer --folder projects/garden
```

**A phone or tablet as his face:** add `--lan`. He prints an address and a six-digit code to type in. The browser will warn you about the certificate the first time, because he made his own; phones only allow the camera and microphone on secure pages. If you use [Tailscale](https://tailscale.com), `tailscale serve 4747` does the same with no warning.

He's on one screen at a time. Tap his face on another and he moves there.

`node robby/hub/server.js --help` lists the rest. To make him the only thing on a laptop: `google-chrome --app=http://localhost:4747 --start-fullscreen`

## Living with him

- **Say his name** to get his attention, or tap his face. After that you can just talk.
- **"Robby, be quiet for an hour"**, "you can talk more", "stop exploring" all work, and so do the same choices in Settings.
- **Tap him** while he's talking to stop him.
- **When he needs permission** the screen turns red and shows exactly what he wants to run. Only a tap says yes, never a voice.

| How talkative | |
|---|---|
| Quiet | Speaks only when you say his name |
| Polite | Uses his judgement, and errs toward silence |
| Chatty | Can join a conversation when he has something to add |

## His memory

Everything he remembers is in one folder, `~/Robby`, as plain text you can read, edit, copy or back up:

```
personality.md      who he is, which grows slowly
house.md            your house rules, which win over his own ideas
journal/            what happened, day by day, kept for good
knows/              what he knows about people, places and things
photos/             pictures he chose to keep
history/            earlier versions of anything he rewrote
```

A new session starts with his personality, the house rules, what he knows and the last few days, and can search the rest. At the end of the day he looks back over it and tidies up what matters. Ask him to forget something and it goes from every file here, but Claude Code keeps its own transcripts in `~/.claude/projects` on the computer it runs on.

## Privacy

- He can listen and look whenever he likes while he's awake. The Ears and Eyes buttons show it and switch it off, and he can't switch them back on. **His face blinks whenever he takes a picture.**
- Following you with his eyes and noticing changes happen on the device. Pictures go to Claude when he's spoken to, when he's wondering about something, or when he chooses to look. They aren't saved unless he keeps one.
- No sound is ever recorded. Your browser turns speech into text, and may use its maker's servers to do it; Settings can keep it on the device in recent Chrome, Edge and Firefox. Speech that wasn't meant for him is forgotten after five minutes, but may go to Claude as background if someone speaks to him before then.
- Let visitors know he's there. In some places you need people's agreement to listen to them.

## What it costs

He uses your Claude plan through Claude Code, like any session. Each thing you say is a turn, and so is each moment of his own: about five an hour on the normal setting, more when the room keeps changing, never more than 40 a day, and none with exploring switched off.

## Your terminal sessions

Robby can also watch the Claude Code sessions you run yourself, tell you when one finishes or gets stuck, and let one of them do his thinking for a while. Start him with `--connect` and run the line he prints, here or on another machine (over `ssh -R 4747:localhost:4747 other-machine`). To talk to an idle session, start it with `claude --dangerously-load-development-channels server:robby`; that's how Claude Code runs a home-made channel while channels are in preview.

## What's here

```
web/      the body: face, senses, manners, character. Runs in any browser
hub/      his home: memory, screens, and the link to Claude Code
bridge/   links terminal sessions to him
docs/     DESIGN.md: why it's built this way, and what earlier robots taught us
test/     npm test
```
