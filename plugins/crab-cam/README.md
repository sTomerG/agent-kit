# crab-cam

A Claude Code mod: a small crab above the prompt acts out what Claude is doing, in the terminal, the desktop app and VS Code. Beside it, a shell shows how full the context window is and how much of your rate limits is used. When Claude puts subagents to work, the Crab crew pane gives each one a crab of its own.

> Optimised for the Claude Code desktop app.

![The crab-cam band cycling through thinking, reading, searching, writing code, running tests, git and done](assets/demo-scenes.svg)

## Install

```bash
claude plugin marketplace add sTomerG/agent-kit
claude plugin install crab-cam@agent-kit
```

Requires Claude Code v2.1.314 or later; tested with v2.1.314, v2.1.319, v2.1.323, v2.1.332, v2.1.335 and v2.1.337.

To get new versions, run `claude plugin update crab-cam@agent-kit`, or enable auto-update for the marketplace under `/plugin` → Marketplaces.

## Commands

| Command | What it does |
| :- | :- |
| `/crab-cam` | Hide or show the crab |
| `/crab-cam demo` | Play every scene, three seconds each, with a sample crew in the Crab crew pane near the end |
| `/crab-cam meter` | Hide or show the shell meter: the shell and its pearls |
| `/crab-cam details` | Show or hide the meter's readings in figures |
| `/crab-cam cost` | Show or hide what the session and the turn cost |
| `/crab-cam context percent`, `tokens` or `both` | Show the context in the readings as `42%`, `84k`, or `84k / 200k · 42%` |
| `/crab-cam commands` | Show commands as typed, or go back to the description of what they do |
| `/crab-cam crew` | Open or close the Crab crew pane |

The choices for the crab, `meter`, `details`, `cost`, `context` and `commands` stay in effect: a new session starts with the choices you made last.

## Scenes

The scene follows the tool Claude calls. A shell command is read for what it does, so `cat` shows reading and `cd repo && git status` shows git.

| Scene | Shown when |
| :- | :- |
| thinking, writing a reply | Claude reasons or writes text |
| reading | `Read`, or `cat`, `head`, `tail`, `sed -n`, `jq` in a shell |
| writing code | `Edit`, `Write`, or `sed -i`, `cat > file` in a shell |
| searching | `Grep`, `Glob`, or `grep`, `rg`, `find`, `ls` in a shell |
| browsing the web | `WebFetch`, `WebSearch`, browser tools, `curl`, `wget` |
| running a command | any other shell command |
| running tests | `pytest`, `vitest`, `jest`, `npm test`, `cargo test` and the like |
| working with git | `git` and `gh`, also further on in a chain such as `make build && git status` |
| installing packages | `npm install`, `pip install`, `uv add`, `brew install` and the like |
| briefing its crew | while Claude writes the calls that start subagents or a workflow, before any of them has started; the line under it says what the one subagent is for, or how many there are, such as `briefing 3 subagents`; a workflow alone gets no line |
| running a crew | subagents and workflows, during the turn and while they run on after it; the line under it says how many are at work and what they are doing, such as `crew of 3: 2 reading, 1 running tests` |
| making a plan | plan mode and task lists |
| loading a skill | `Skill` |
| writing text | an edit to a text file: `.md`, `.txt`, `.rst`, `README`, `CHANGELOG` and the like |
| designing | an edit to a stylesheet or an `.svg`, a design or Figma tool, a design or diagramming skill, the start of an artifact, and an edit to an `.html` page later in that same turn |
| remembering something | an edit to `CLAUDE.md`, `MEMORY.md` or a memory file |
| sharing something | artifacts and files sent to you |
| a question for you, waiting for permission | Claude asks, or a permission dialog is open |
| waiting on a background task | Claude polls a background command or timer, or the turn ended with a command still running |
| using a tool | any other tool |
| tidying up its memory | the conversation is compacted |
| oops | a tool call failed, or an API error or refusal ended the turn |
| done, resting | the turn ended |

The crab stays on "Claude is running a crew" until its subagents return. What each of them is doing shows in the [Crab crew pane](#crab-crew-pane).

Where an organization manages Claude Code (a managed settings file on the computer, or a Team or Enterprise plan), the built-in security plugin `cc-plugin-sec-default` keeps the plugins you install out of some events: every classic hook event and the compaction. crab-cam reads the same facts from other events, except the start of a compaction. On such a computer the crab does not tidy up while the conversation is compacted, and Claude Code notes that crab-cam's `session.compact` hook was skipped.

## Meter

The shell fills as things are used:

- **Ribs**: the context window.
- **Five pearls**: the 5-hour rate limit.
- **Seven smaller pearls**: the weekly rate limit.

The last two units of a gauge turn red above 85%. The pearls are left out on accounts without rate-limit windows.

The meter has three parts, and each has its own switch:

- **The shell and its pearls**: on by default. `/crab-cam meter` hides or shows them.
- **The readings in figures**: off by default. `/crab-cam details` shows or hides them.
- **The cost**: off by default. `/crab-cam cost` shows or hides it.

To keep the band narrow, turn off the shell and keep the readings.

| Default | With details and cost (`/crab-cam details`, `/crab-cam cost`) |
| :- | :- |
| ![The meter filling up: the shell with the context window, the pearls with the rate limits](assets/demo-meter.svg) | ![The same meter with its readings in figures beside it, and the cost beside them](assets/demo-meter-details.svg) |

### Context in tokens

The readings show the context as a percent by default. `/crab-cam context` changes the format:

| Command | Context window shows |
| :- | :- |
| `/crab-cam context percent` | `42%` |
| `/crab-cam context tokens` | `84k`: the tokens of the last request |
| `/crab-cam context both` | `84k / 200k · 42%`: the tokens, the size of the window, and the percent |

`/crab-cam context` alone tells which format is on. Where Claude Code does not give the tokens, the readings show the percent.

### Cost

With `/crab-cam cost` on, a table shows the cost in US dollars, as `/cost` counts it:

- **Session**: the whole session so far. A compaction does not reset it; `/clear` starts it again at zero.
- **This turn**: the turn that runs now, growing with each response, subagents included. Between turns, the turn that ended last.
- **at API prices**: on an account with rate-limit windows, a note that the figures are what the API would charge, not what your subscription costs.

The figures are to the cent; a turn that cost less shows as `<$0.01`. They show from the first reading on. The cost of a subagent that runs on after its turn counts in that turn's figure.

Before crab-cam 0.6.0, the cost showed with the details. If you had the details on, the cost stays on after the update.

## Crab crew pane

![The Crab crew pane: two subagents and a workflow's three agents, each with a crab in its own colour acting out its work](assets/demo-pane.svg)

While subagents are at work, the crew stands beside the crab in the band: a small crab for each, in its card's colour, bobbing while it works and still with a tick once it is done. Past three, the band says how many more. While the pane is closed, a **Watch crew ↗** button beside them opens it. `/crab-cam crew` opens or closes it too. A new round of subagents, the first after all the earlier ones are through and their workflows have ended, clears the cards of the round before.

- **Groups**: subagents under one heading, a workflow's agents under another, named after the workflows running. Each heading says how many are still running and folds when you click it.
- **Crab**: each subagent has its own colour, starting with green, and acts out its own scene. Orange stays Claude's own. Past six subagents in one round, the colours repeat. The terminal draws the crab in block glyphs, as the band does.
- **Title**: the task a subagent was given, or the label a workflow gave its agent. A workflow's agent without a label goes by its type and a number, such as `Explore 2`.
- **Time**: how long it has been at work, at the title's right, behind a tick when done or a cross when it failed.
- **Scene line**: under the title, what it is doing now and what about, such as `Running tests · claude plugin test`.
- **Pills**: the agent's type, then its model and tokens once there is a reading, such as `Explore`, `Haiku 5.5` and `3.8k tokens`. An agent titled by its type gets no type pill. The terminal has no fills, so there they go on a line of their own.
- **Steps**: click Steps to unfold its last 50 steps, such as `Read · register.tsx` or `Ran tests · claude plugin test`.
- **When it ends**: the crab shows done or oops, and the card stays until the next round.

The pane takes its ideas from helper-desk, a mod by Ben AI. No code of it is used.

## Development

```bash
claude --plugin-dir ./plugins/crab-cam   # load from disk, reload on save
claude plugin test plugins/crab-cam      # run the tests
claude plugin validate plugins/crab-cam  # check the manifest and hooks
npx tsx plugins/crab-cam/scripts/make-demo.mts  # redraw the drawings in assets/
```

The editor types under `.claude-plugin/types/` are generated and not committed. Claude Code writes them for your version when it loads the mod with `--plugin-dir`.

---

An unofficial community project, not affiliated with or endorsed by Anthropic.
