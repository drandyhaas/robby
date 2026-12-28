# Design

## Body, mind and memory

```
 any old device with a browser        Robby's computer                 wherever Claude Code is
 ┌───────────────────────────┐       ┌──────────────────────┐         ┌───────────────────────┐
 │ body                      │       │ hub                  │         │ mind                  │
 │  face, voice, ears, eyes  │ ----> │  memory: ~/Robby     │ ------> │  a Claude Code        │
 │  reflexes: is it for me?  │ <---- │  which screen he's on│ <------ │  session with all     │
 │  is now a good moment?    │       │  who may connect     │  (ssh)  │  its usual tools      │
 └───────────────────────────┘       └──────────────────────┘         └───────────────────────┘
```

The three can be one laptop or three machines.

**Claude does all the thinking.** Robby is an interface: every word he says in conversation comes from Claude Code, and so does every choice about what to do, notice, ask or remember. The device only handles what has to be instant or strict: drawing, hearing, seeing, timing and limits.

- **The body is a web page**, because that's the one thing every old device can run. It's plain JavaScript that browsers from about 2018 can read, draws at 30 frames a second on one canvas, and gives up sharpness before it gives up motion.
- **The hub is one Node program with no dependencies.** It lives on Robby's own computer because his memories do.
- **The mind is replaceable.** It reaches the body and the memories only through tools the hub serves, so a new session, another model or another computer is still Robby.

## Reflexes and judgement

Whether to speak is decided twice.

**On the device** (`web/manners.js`) are firm limits: was it said to him, is anyone talking, has he spoken unasked too recently, has he been hushed, is it late. **In Claude** (`web/persona.js`) is the judgement: what's going on, would they be glad to hear this, is it private.

A remark reaches a room only if both agree, and Claude is told about anything held back. Everything Claude hears about comes with a short note on the moment: the time, how loud it is, who's about, what was overheard, how his last remark went down.

| Heard | What happens |
|---|---|
| His name, or a follow-up in a conversation | Goes to Claude as a request |
| Might be for him | Goes to Claude, who usually answers `[quiet]` |
| People talking to each other | Kept for five minutes as background |
| A question nobody answered | After a pause, Claude may offer an answer |

## Being independent, safely

Every few minutes, when it's calm, Robby gets a moment of his own: sooner if something in the room has changed. He can look, listen, search the web, read, remember, and ask one question. If nobody answers, the gap before his next remark doubles.

**What nobody asked for, he can't do.** The hub checks every tool call before Claude Code runs it. Unless someone has actually spoken to him, anything that would change something is refused, whatever the permission mode, and if the check can't be made the tool doesn't run. So a passing thought can't run a command, and neither can background chatter. What people do ask for still goes through Claude Code's own permissions, with a tap on the screen. Anyone who says his name can ask, so think about who's in the room before loosening those.

## Smaller choices

- **Feelings travel inside the text.** Claude writes `[curious] What's that?` and the face changes as the words are spoken. A tool call for each would be slow.
- **The mouth is driven by spelling.** Pages can't hear their own speech engine, so lip shapes come from the letters.
- **The blink is the shutter.** You can always tell when he looked.
- **Forgetting is real.** Tidying keeps old versions; being asked to forget removes them too.
- **A tap to approve.** Speech recognition isn't reliable enough to turn a cough into permission.
- **His home can be in the cloud, but not in a Claude Code cloud session.** Those pause a few minutes after the last message, and nothing outside can connect in, so there'd be nobody to hear a phone. A GitHub codespace is a whole computer with a private web address, so the same hub runs there unchanged.
- **Forwarded means a stranger.** A tunnel's visitors look as if they come from this computer. Anything that says it was forwarded, and everything in a codespace, needs the six-digit code.
- **Signing in from his screen.** The hub runs `claude auth login` and passes the link out and the code back, because pasting into a terminal on a phone is miserable. The hub keeps neither.

## What earlier projects taught us

| Where | What we took from it |
|---|---|
| [embodied-claude](https://github.com/lifemate-ai/embodied-claude) gives Claude Code eyes, ears, a neck, a voice and long-term memory through separate MCP servers | A body as tools, memory that outlives a session, urges with limits, and a check outside the model before anything is said. It needs a camera, Python and often a GPU; we wanted a browser and nothing else |
| [VisionClaude](https://github.com/mrdulasolutions/visionclaude) links an iPhone app or smart glasses to a Claude Code session through a channel | Confirms the channel route. We made it work without an app |
| [Reachy Mini's conversation app](https://github.com/pollen-robotics/reachy_mini_conversation_app) | A way to choose to do nothing. Holding still while someone speaks. Next: turning the voice down, not off, when someone might be interrupting |
| [Speak or Stay Silent](https://arxiv.org/abs/2603.11409) (2026) tested language models on when to speak in a group | They strongly favour speaking, and repeating the instructions hardly helped. That's why the limits are on the device. Being mentioned but not addressed is the hard case, so it's treated separately |
| [Inner Thoughts](https://arxiv.org/abs/2501.00383) (CHI 2025) | Reasons to speak: relevant, new, wanted, timely. Look for reasons not to as well |
| [157 robot faces](https://spectrum.ieee.org/what-people-see-in-157-robot-faces) (HRI 2018) | Keep the mouth and pupils: faces without them were liked and trusted less. Brows read as intelligent. Blush divides people, so he mostly lost his. Irises were liked, so he gained some |
| [Response delay study](https://arxiv.org/abs/2507.22352) (CUI 2025) | Waits over four seconds feel bad, and natural signs of thinking help. He looks up and his mouth wanders while he thinks, and Claude opens a long answer with a few words |
| Studies of [agents moving between bodies](https://arxiv.org/abs/2007.05801) | People trust an agent more when both its identity and what it knows come along. So he moves whole |
| Research on [what robots should disclose](https://www.frontiersin.org/articles/10.3389/frobt.2023.1236733), and later work citing it | Share less when outsiders are present, or only when asked. In company he says there's news, not what it is |
| [Anki, Jibo and Kuri](https://spectrum.ieee.org/anki-jibo-and-kuri-what-we-can-learn-from-social-robotics-failures) | Charm wears off. Being useful, and changing over time, is what lasts |

## Limits worth knowing

- He stops listening while he talks, because a laptop hears its own speakers. Tap to interrupt.
- He can't tell voices apart, so "several people" comes from what Claude sees and from how the talk goes.
- Speech recognition needs Chrome, Edge, Safari, or a recent Firefox on a computer. Elsewhere, use the keyboard's mic key.
- Claude Code needs 4 GB of memory and Windows 10 (1809), macOS 13, Ubuntu 20.04 or newer. On an older machine, use `--on`.
- Two people asking for different things at once will be heard as one conversation.

## Next

1. **Better ears.** Whisper on the hub: private, the same in every browser, able to tell people apart, and able to hear someone over his own voice.
2. **Movement.** The hub would serve a `move` tool, off unless a motor board answers. Every move has a time limit and stops if the connection drops, as embodied-claude's robot base does. A page can drive motors over USB or Bluetooth in Chrome, and on any phone at all by [blinking a corner of the screen at light sensors](https://hackaday.io/project/184720-web-smart-phone-screen-blink-bot/details).
3. **Recognising people**, only those who want him to.
