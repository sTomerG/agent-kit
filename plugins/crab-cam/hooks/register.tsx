import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register, Timer } from 'claude-code'

import type { Activity, ContextFormat, Crew, CrewBand, CrewView, Meter, Scene } from '../types'
import type { Helper, Lingering } from './activity'
import {
  activityOf,
  activityOfStreaming,
  briefLine,
  endedTaskIds,
  helpersLine,
  isBrief,
  isHandback,
  isToldByArgs,
  lingeringOf,
  opensDesign,
  sceneOfLingering,
  whole,
} from './activity'
import { NO_CREW, amend, bandOf, finish, isWorking as isCrewWorking, join, leave, sampleCrew, step, workflowNameOf } from './crew'
import { costLines, meterAlt, meterLines, meterRow, meterSvg, meterWidth } from './meter'
import { PANE, PANE_TITLE, crabRow, crewTree, groupKey, stepsKey } from './pane'
import { BAND_CREW, CRAB_WIDTH, CREW_GLYPH, PROP_WIDTH, SCENE_HEIGHT, crabSvg, crewSvg, propSvg, resumed, sceneRows } from './scenes'

const COMMAND = 'crab-cam'
const REST_AFTER_MS = 8000
const TICK_MS = 600
// The detail may run on to a second line: the layout cuts whatever is wider
// than the room before the shell, so the limit only keeps it to two lines.
const DETAIL_LENGTH = 140
// A detail up to this long is taken to fit on one line.
const ONE_LINE = 60
// How long a tool's scene stays up at least, so a call that returns at once
// is still seen; a failure stays longer.
const HOLD_MS = 1200
const ERROR_HOLD_MS = 2500
// How long after the permission check asks the crab waits before it shows the
// dialog: auto mode puts the question to its classifier first, and no dialog
// opens for a call the classifier settles. The classifier can take longer
// than this; its verdict then takes the permission scene away again.
const ASK_AFTER_MS = 250
const MAX_HELD = 3
// How long the last tool's scene stays once the tool is through before the
// crab goes back to thinking: the model's pause between two calls is mostly
// shorter, and the work then reads as one stretch of reading or searching.
const THINK_AFTER_MS = 5000
const DEMO_MS = 3000
// The demo's crew at work, near its end, is held long enough to watch it in the pane.
const DEMO_CREW_MS = 12_000
// How often the elapsed times on the crew's cards move on.
const CREW_CLOCK_MS = 1000
const DEMO_DETAIL = 'demo'
const DEMO: readonly Activity[] = [
  'thinking',
  'reading',
  'coding',
  'writing',
  'designing',
  'terminal',
  'testing',
  'git',
  'installing',
  'searching',
  'web',
  'planning',
  'skill',
  'memory',
  'tool',
  'sharing',
  'waiting',
  'permission',
  'error',
  'compacting',
  'talking',
  'asking',
  'briefing',
  'delegating',
  'done',
]

const scene = atom({ plugin: 'crab-cam', key: 'scene' } as const, { activity: 'idle', detail: '' })
// The switches /crab-cam sets. Each is kept in $.store too, under the key of
// its state, so a new session starts with the choices the person made last.
const HIDDEN = { plugin: 'crab-cam', key: 'isHidden' } as const
const isHidden = atom(HIDDEN, false)
const frame = atom({ plugin: 'crab-cam', key: 'frame' } as const, 0)
const meter = atom({ plugin: 'crab-cam', key: 'meter' } as const, {
  context: null,
  tokens: null,
  window: null,
  fiveHour: null,
  week: null,
  session: null,
  turn: null,
} as Meter)
const METERED = { plugin: 'crab-cam', key: 'isMetered' } as const
const isMetered = atom(METERED, true)
const DETAILED = { plugin: 'crab-cam', key: 'isDetailed' } as const
const isDetailed = atom(DETAILED, false)
const COSTED = { plugin: 'crab-cam', key: 'isCosted' } as const
const isCosted = atom(COSTED, false)
const FORMAT = { plugin: 'crab-cam', key: 'contextFormat' } as const
const contextFormat = atom(FORMAT, 'percent' as ContextFormat)
const FORMATS: readonly ContextFormat[] = ['percent', 'tokens', 'both']
// Each format in words, with an example, for the command's answers.
const FORMAT_WORDS: Record<ContextFormat, string> = {
  percent: 'a percent (42%)',
  tokens: 'tokens (84k)',
  both: 'tokens of the window, and a percent (84k / 200k · 42%)',
}
// Whether a command shows as typed rather than by its description.
const RAW = { plugin: 'crab-cam', key: 'isRaw' } as const
const isRaw = atom(RAW, false)
const crew = atom({ plugin: 'crab-cam', key: 'crew' } as const, NO_CREW)
const demoCrew = atom({ plugin: 'crab-cam', key: 'demoCrew' } as const, null as Crew | null)
const crewView = atom({ plugin: 'crab-cam', key: 'crewView' } as const, { open: [], folded: [] } as CrewView)

// The band's button that opens the pane while a crew works and it is closed.
const WATCH = 'watch-crew'
const WATCH_LABEL = 'Watch crew ↗'

// What the band draws of the crew: its crabs while one is at work, whether to
// offer the pane, the time the band's drawings are drawn at, and when its
// scene was first drawn.
type Watch = { band: CrewBand | undefined; isOffered: boolean; now: number; since: number }

// What the band shows of the meter: each part has a switch of its own, so the
// figures can stand without the drawing. Undefined where all three are off.
type Gauges = { meter: Meter; isDrawn: boolean; isDetailed: boolean; isCosted: boolean; format: ContextFormat }

const LABELS: Record<Activity, string> = {
  idle: 'Claude is resting',
  thinking: 'Claude is thinking',
  reading: 'Claude is reading',
  coding: 'Claude is writing code',
  writing: 'Claude is writing text',
  designing: 'Claude is designing',
  terminal: 'Claude is running a command',
  searching: 'Claude is searching',
  web: 'Claude is browsing the web',
  briefing: 'Claude is briefing its crew',
  delegating: 'Claude is running a crew',
  talking: 'Claude is writing a reply',
  asking: 'Claude has a question for you',
  planning: 'Claude is making a plan',
  tool: 'Claude is using a tool',
  done: 'Done!',
  permission: 'Claude is waiting for your permission',
  compacting: 'Claude is tidying up its memory',
  error: 'Oops, that went wrong',
  waiting: 'Claude is waiting on a background task',
  testing: 'Claude is running tests',
  git: 'Claude is working with git',
  installing: 'Claude is installing packages',
  skill: 'Claude is loading a skill',
  memory: 'Claude is remembering something',
  sharing: 'Claude is sharing something with you',
}

// A command comes with a description of what it does in plain words, the one
// the app shows too: that goes before the command itself.
const DETAIL_KEYS = ['file_path', 'notebook_path', 'description', 'command', 'pattern', 'query', 'url', 'skill'] as const
// The same with the command itself first, for who wants to see what runs.
const RAW_KEYS = ['file_path', 'notebook_path', 'command', 'pattern', 'query', 'url', 'description', 'skill'] as const

// A detail cut to what the band has room for.
function clip(text: string): string {
  return text.length > DETAIL_LENGTH ? `${text.slice(0, DETAIL_LENGTH - 1)}…` : text
}

// What the call is about, in a few words: the file's name, what the command
// does, the pattern.
function detailOf(tool: string, args: Readonly<Record<string, unknown>>, raw = false): string {
  for (const key of raw ? RAW_KEYS : DETAIL_KEYS) {
    const value = args[key]

    if (typeof value !== 'string' || value === '') {
      continue
    }

    const isPath = key === 'file_path' || key === 'notebook_path'

    return clip(isPath ? (value.split('/').pop() ?? value) : (value.split('\n')[0] ?? value))
  }

  return tool.startsWith('mcp__') ? (tool.split('__').pop() ?? '') : ''
}

// The arguments that say what a call is about before it is made, once all of
// one has arrived: the file written to, the skill, what a command does.
const EARLY_KEYS = ['file_path', 'skill', 'description'] as const
const RAW_EARLY_KEYS = ['file_path', 'skill', 'command'] as const

// What a call is about while its arguments are still arriving; nothing until
// one of the telling ones is whole.
function detailOfStreaming(tool: string, json: string, raw: boolean): string {
  for (const key of raw ? RAW_EARLY_KEYS : EARLY_KEYS) {
    const value = whole(json, key)

    if (value !== undefined) {
      return detailOf(tool, { [key]: value })
    }
  }

  return ''
}

type Painted = { activity: Activity; detail: string; hold: number }

type Call = { tool: string; activity: Activity; detail: string }

let isWorking = false
// The helpers at work when the crew was last briefed: one not among them
// started from the brief, and the crab moves on from briefing to the crew.
let briefedBefore = new Set<string>()
// Whether the conversation is being compacted: the crab tidies up until it is
// through, whatever comes and goes meanwhile.
let isCompacting = false
// What the session had cost in US dollars when this turn began: the turn has
// cost what the session costs on top of it. Unknown until a turn starts in
// this load of the mod.
let turnFrom: number | undefined
// Whether this turn has taken up design work, by a design skill or tool or
// the start of an artifact: a page written after that is designed, not coded.
let isDesigning = false
// The main loop's calls still running, by tool_use_id, in the order begun.
const calls = new Map<string, Call>()
let pending: Promise<unknown> = Promise.resolve()
let rest: Timer | undefined
let ticker: Timer | undefined
let demo: Timer | undefined
// Moves the demo's sample crew on while the demo plays, from when it began.
let demoCrewClock: Timer | undefined
let demoStarted: number | undefined
// Whether the demo opened the pane for its crew, and so closes it after.
let isDemoPane = false
let muse: Timer | undefined
// The call a dialog is open for, by tool_use_id, while one is.
let asking: string | undefined
// Shows a call's dialog a moment after the permission check asked, unless the
// classifier took the question first or the call was let through; by
// tool_use_id, as calls run side by side.
const askLater = new Map<string, Timer>()
// A task left running in the background, by the call that started it and the
// helper whose call that was. One whose helper was resumed since ends with the
// helper's next turn: its end is told to the helper, not to the main loop.
type Background = Lingering & { toolUseId: string; owner?: string; isResumed?: boolean }
// The tasks left running in the background, each from the call that started
// it until the notification, or the call or the turn, that ends it.
let lingering: readonly Background[] = []
// The helpers at work, by agent id: subagents and a workflow's agents alike,
// each from its first event until its own turn ends, during a turn and after.
const helpers = new Map<string, Helper>()
// Runs while the helpers' line was drawn a moment ago; what changes meanwhile
// is drawn once it is through, so six helpers at once do not make it flicker.
let helperBeat: Timer | undefined
let isHelperLineStale = false
// The pane's crew is written one change after another, each with the time it
// was made, so a helper's first step never lands before the helper does.
let crewWrites: Promise<unknown> = Promise.resolve()
// The helpers the pane has taken on, so each is taken on once.
const enlisted = new Set<string>()
// The helpers whose end was heard: what comes from one after is left alone.
const finished = new Set<string>()
// The workflows called and not yet through, by name: a round with one of them
// goes on between its agents.
let runningWorkflows: readonly string[] = []
// Whether a workflow runs, named or not: called and not yet seen through.
let isWorkflowAfoot = false
// Whether a workflow was called while no helper was at work: its first agent
// starts a round of its own, even under a name the last round had.
let isRunCalled = false
// Runs while one of the crew is at work, moving its elapsed time on.
let crewClock: Timer | undefined
// The workflows called while no round of helpers runs: the next round's.
let upcoming: readonly string[] = []
// The scene on screen, the hold it is under, and what came in meanwhile.
let current: Painted | undefined
// The scene the band last drew, and when it first drew it: its drawings are
// drawn as far along as they have been on screen.
let drawn: { activity: Activity; at: number } | undefined
let busy: Timer | undefined
let held: Painted[] = []
let trailing: Painted | undefined

// The next scene due: held ones in the order made, then the latest unheld one.
function takeQueued(): Painted | undefined {
  const [first, ...others] = held
  held = others

  if (first !== undefined) {
    return first
  }

  const last = trailing
  trailing = undefined

  return last
}

// Brings the pane's time up to now: the demo's sample crew, or the real one
// when it has anyone. The pane's drawings are as far along as its last redraw
// says, and a redraw of the band draws the pane again from that last one: a
// pane last drawn a second ago would then show every crab a second back.
async function freshenPane($: EngineInterface): Promise<void> {
  const started = demoStarted

  if (started !== undefined) {
    const now = await $.clock.now()
    await update($, demoCrew, () => sampleCrew(started, now))
  } else if ((await read($, crew)).members.length > 0) {
    await changeCrew($, (before, now) => ({ ...before, now }))
  }
}

// Draws a scene, or queues it while the one on screen is still held. Writes
// run one after another and off the caller's path, so a stream of chunks
// never waits on the crab and two changes land in the order made.
function paint($: EngineInterface, activity: Activity, detail: string, hold = 0): void {
  const wanted: Painted = { activity, detail, hold }

  if (busy !== undefined) {
    if (hold > 0) {
      held = [...held, wanted].slice(-MAX_HELD)
      trailing = undefined
    } else {
      trailing = wanted
    }

    return
  }

  if (current?.activity !== activity || current.detail !== detail) {
    const next: Scene = { activity, detail }
    // The pane first, so the band's redraw finds it current.
    pending = pending
      .then(() => freshenPane($))
      .then(() => update($, scene, () => next))
      .catch(() => undefined)
  }

  current = wanted

  if (hold > 0) {
    busy = $.clock.after(hold, () => {
      busy = undefined
      const due = takeQueued()

      if (due !== undefined) {
        paint($, due.activity, due.detail, due.hold)
      }
    })
  }
}

// Drops the hold on the scene on screen and what is queued behind it, so the
// next scene shows at once and nothing from before it shows after.
function flush(): void {
  busy?.cancel()
  busy = undefined
  held = []
  trailing = undefined
}

// What the session is doing; held back while the demo has the crab. Helpers
// at work show as how many there are and what they are doing, which says more
// than the description of the call that started them. Once one of the crew it
// was briefing has started, the crab is with the crew.
function show($: EngineInterface, wanted: Activity, detail = '', hold = 0): void {
  if (demo === undefined) {
    const isStarted = wanted === 'briefing' && [...helpers.keys()].some(id => !briefedBefore.has(id))
    const activity = isStarted ? 'delegating' : wanted
    const isCounted = activity === 'delegating' && helpers.size > 0
    paint($, activity, isCounted ? clip(helpersLine([...helpers.values()])) : detail, hold)
  }
}

function stopMusing(): void {
  muse?.cancel()
  muse = undefined
}

// Back to thinking once nothing new has come for a while.
function museLater($: EngineInterface): void {
  stopMusing()
  muse = $.clock.after(THINK_AFTER_MS, () => {
    muse = undefined

    if (isWorking && calls.size === 0) {
      show($, 'thinking')
    }
  })
}

// Only the terminal's glyph scenes are animated by a tick; the desktop's
// drawing animates itself.
async function startTicking($: EngineInterface): Promise<void> {
  if (ticker === undefined && (await $.session.surfaces()).includes('terminal')) {
    ticker = $.clock.every(TICK_MS, () => {
      void update($, frame, tick => (tick + 1) % 60).catch(() => undefined)
    })
  }
}

function stopTicking(): void {
  ticker?.cancel()
  ticker = undefined
}

// The scene between turns: the background work still going, or rest.
function settle($: EngineInterface): void {
  if (helpers.size > 0) {
    show($, 'delegating')

    return
  }

  // A subagent's end is heard as it happens, so one the stop still listed is
  // through by now; a workflow may be between two of its agents.
  const scene = sceneOfLingering(lingering.filter(task => task.type !== 'subagent'))

  if (scene === undefined) {
    stopTicking()
    show($, 'idle')
  } else {
    show($, scene.activity, clip(scene.detail))
  }
}

// The scene of a turn under way: the call still running that began last, else
// thinking.
function resume($: EngineInterface): void {
  const last = [...calls.values()].pop()

  if (last === undefined) {
    show($, 'thinking')
  } else {
    show($, last.activity, last.detail)
  }
}

// Back to what the session is doing, after something else had the crab.
function restore($: EngineInterface): void {
  if (isWorking) {
    resume($)
  } else {
    settle($)
  }
}

// Draws the helpers' line where the crab is on helpers: during a turn only
// while the scene is theirs already, between turns whenever the crab is settled.
function drawHelpers($: EngineInterface): void {
  if (isCompacting) {
    return
  }

  if (!isWorking) {
    if (rest === undefined) {
      settle($)
    }
  } else if (current?.activity === 'briefing') {
    if ([...helpers.keys()].some(id => !briefedBefore.has(id))) {
      show($, 'delegating')
    }
  } else if (current?.activity === 'delegating') {
    if (helpers.size > 0) {
      show($, 'delegating')
    } else {
      resume($)
    }
  }
}

// A helper came, went or took up something else.
function helpersChanged($: EngineInterface): void {
  if (helperBeat !== undefined) {
    isHelperLineStale = true

    return
  }

  drawHelpers($)
  helperBeat = $.clock.after(HOLD_MS, () => {
    helperBeat = undefined

    if (isHelperLineStale) {
      isHelperLineStale = false
      helpersChanged($)
    }
  })
}

// Takes note of a helper: that it is there, and what is new about it.
function noteHelper($: EngineInterface, id: string, news: Partial<Helper> = {}): void {
  if (finished.has(id)) {
    return
  }

  const before = helpers.get(id)
  const now: Helper = { activity: 'thinking', ...before, ...news }
  helpers.set(id, now)

  if (before?.activity !== now.activity || before.about !== now.about) {
    helpersChanged($)
  }
}

function dropHelper($: EngineInterface, id: string): void {
  finished.add(id)

  if (helpers.delete(id)) {
    helpersChanged($)
  }
}

// Drops the helpers that are through without their end having been heard, as
// after a crash or a reload: those the engine lists as no longer running, and
// those it does not list at all, a workflow's, once no workflow is left
// running. The pane's cards count too, as a reload forgets who was at work.
async function pruneHelpers($: EngineInterface): Promise<void> {
  const working = (await read($, crew)).members.filter(member => member.phase === 'working').map(member => member.id)
  const ids = [...new Set([...helpers.keys(), ...working])]

  if (ids.length === 0) {
    return
  }

  const listed = await $.agent.list().catch(() => undefined)

  if (listed === undefined) {
    return
  }

  const hasWorkflow = lingering.some(task => task.type === 'workflow')

  for (const id of ids) {
    const info = listed.find(agent => agent.id === id)

    if (info === undefined ? !hasWorkflow : info.status !== 'running') {
      dropHelper($, id)
      const hasFailed = info !== undefined && info.status !== 'completed'
      void changeCrew($, (before, now) => amend(before, id, member => finish(member, hasFailed, now)))
    }
  }
}

function changeCrew($: EngineInterface, change: (before: Crew, now: number) => Crew): Promise<unknown> {
  crewWrites = crewWrites
    .then(async () => {
      const now = await $.clock.now()

      return update($, crew, before => change(before, now))
    })
    .catch(() => undefined)

  return crewWrites
}

function stopCrewClock(): void {
  crewClock?.cancel()
  crewClock = undefined
}

function startCrewClock($: EngineInterface): void {
  crewClock ??= $.clock.every(CREW_CLOCK_MS, () => {
    void changeCrew($, (before, now) => {
      if (!isCrewWorking(before)) {
        stopCrewClock()

        return before
      }

      return { ...before, now }
    })
  })
}

// Tells a subagent from a workflow's agent: the engine lists the first, never
// the second. Nor does it list its own forks, which are no one's crew: an
// agent it does not list counts as a workflow's once one is known to run, or
// once it has a type, which forks do not get.
async function sortMember($: EngineInterface, id: string): Promise<void> {
  const listed = await $.agent.list().catch(() => undefined)
  const info = listed?.find(agent => agent.id === id)
  const hasWorkflow = lingering.some(task => task.type === 'workflow')

  await changeCrew($, before =>
    amend(before, id, member => {
      if (member.group !== null) return member
      if (info !== undefined) {
        return { ...member, group: 'subagent', about: member.about ?? (info.description || null), type: member.type ?? info.type }
      }

      return member.type !== null || hasWorkflow || before.workflows.length > 0 ? { ...member, group: 'workflow' } : member
    }),
  )
  // A fork stays in no group: it is no one's crew, and is no reason for a
  // round to go on.
  await changeCrew($, before => (before.members.some(member => member.id === id && member.group === null) ? leave(before, id) : before))
}

// Takes a helper on in the pane the first time it is heard of. The first of a
// new round clears the cards of the last.
function enlist($: EngineInterface, id: string): void {
  if (enlisted.has(id)) {
    return
  }

  enlisted.add(id)
  void changeCrew($, (before, now) => {
    const joined = join(before, id, now, upcoming, goesOn(before))

    if (joined.isNewRound) {
      upcoming = []
      isRunCalled = false
    }

    return joined.crew
  }).then(async () => {
    // The session it came in may have ended meanwhile.
    if (!enlisted.has(id)) {
      return
    }

    startCrewClock($)
    await sortMember($, id)
  })
}

// Whether a round with no one at work goes on: a workflow of it still runs,
// by its name, or one without a name is afoot and the round has its agents.
// A workflow called since starts a round of its own.
function goesOn(before: Crew): boolean {
  if (isRunCalled) {
    return false
  }

  const hasAgents = before.members.some(member => member.group === 'workflow')

  return before.workflows.some(name => runningWorkflows.includes(name)) || (isWorkflowAfoot && hasAgents)
}

// A workflow was called, by name or not: the round under way takes it on, or
// the next one does when none is at work.
function calledWorkflow($: EngineInterface, name: string | undefined): void {
  isWorkflowAfoot = true

  if (name !== undefined) {
    runningWorkflows = runningWorkflows.includes(name) ? runningWorkflows : [...runningWorkflows, name]
  }

  void changeCrew($, before => {
    if (isCrewWorking(before)) {
      return name === undefined || before.workflows.includes(name) ? before : { ...before, workflows: [...before.workflows, name] }
    }

    isRunCalled = true
    upcoming = name === undefined || upcoming.includes(name) ? upcoming : [...upcoming, name]

    return before
  })
}

// A stop lists a workflow still running: the round it began in goes by its
// name, which a workflow called by its saved script never said; or the next
// round does, when none is under way.
function heardWorkflow($: EngineInterface, name: string): void {
  runningWorkflows = runningWorkflows.includes(name) ? runningWorkflows : [...runningWorkflows, name]
  void changeCrew($, before => {
    if (isCrewWorking(before) || goesOn(before)) {
      return before.workflows.includes(name) ? before : { ...before, workflows: [...before.workflows, name] }
    }

    upcoming = upcoming.includes(name) ? upcoming : [...upcoming, name]

    return before
  })
}

function stopTimers(): void {
  stopMusing()

  for (const id of [...askLater.keys()]) {
    stopAsking(id)
  }

  rest?.cancel()
  rest = undefined
}

// The dialog of this call is shown, settled, or no longer to come.
function stopAsking(id: string): void {
  askLater.get(id)?.cancel()
  askLater.delete(id)
}

// A dialog is open for the call: a question or a plan put to the person is
// asking, any other tool's is permission. It stays until the call returns.
function ask($: EngineInterface, id: string, tool: string): void {
  stopAsking(id)
  asking = id

  if (activityOf(tool) === 'asking' || tool === 'ExitPlanMode') {
    show($, 'asking')
  } else {
    show($, 'permission', tool)
  }
}

// What runs in the background changed: the workflows still running are those
// listed, and between turns the crab shows what is left.
function heardBackground($: EngineInterface): void {
  runningWorkflows = []
  isWorkflowAfoot = lingering.some(task => task.type === 'workflow')

  for (const task of lingering) {
    if (task.type === 'workflow' && task.name !== undefined && task.name !== '') {
      heardWorkflow($, task.name)
    }
  }

  void pruneHelpers($)

  if (!isWorking && rest === undefined) {
    settle($)
  }
}

// A call left a task in the background.
function startBackground($: EngineInterface, task: Background): void {
  lingering = [...lingering.filter(other => other.id !== task.id), task]

  if (task.type === 'workflow' && task.name !== undefined) {
    heardWorkflow($, task.name)
  }
}

// What a call that went through says of the background: a task it left
// running there, or one it stopped. A helper's command that ends with the
// helper's answer is no task of the session's.
function heardCall(
  $: EngineInterface,
  call: { tool: string; toolUseId: string; owner?: string },
  args: Readonly<Record<string, unknown>>,
  result: unknown,
): void {
  const { tool, toolUseId, owner } = call

  if (tool === 'TaskStop' || tool === 'KillShell') {
    const id = [args.task_id, args.shell_id].find(value => typeof value === 'string' && value !== '')

    if (typeof id === 'string') {
      endBackground($, [id])
    }

    return
  }

  const task = lingeringOf(tool, args, result)
  const isEndedWithAnswer =
    typeof result === 'object' && result !== null && (result as Readonly<Record<string, unknown>>).backgroundEndsWithFinalResponse === true

  if (task !== undefined && !(owner !== undefined && isEndedWithAnswer)) {
    const name = task.type === 'workflow' ? (task.name ?? workflowNameOf(args)) : undefined
    startBackground($, { ...task, ...(name === undefined ? {} : { name }), toolUseId, ...(owner === undefined ? {} : { owner }) })
  }
}

// The tasks by these ids are over: by their notifications, or stopped by a
// call. A notification names a task by its own id or by the call that started it.
function endBackground($: EngineInterface, ids: readonly string[]): void {
  const left = lingering.filter(task => !ids.includes(task.toolUseId) && (task.id === undefined || !ids.includes(task.id)))

  if (left.length < lingering.length) {
    lingering = left
    heardBackground($)
  }
}

// A helper was resumed: what it left in the background before has ended or
// reported, which is what wakes a helper that waits on its own work.
function resumedHelper(id: string): void {
  lingering = lingering.map(task => (task.owner === id ? { ...task, isResumed: true } : task))
}

// A resumed helper's turn is over: the tasks it waited on are through.
function endResumed($: EngineInterface, id: string): void {
  const left = lingering.filter(task => task.owner !== id || task.isResumed !== true)

  if (left.length < lingering.length) {
    lingering = left
    heardBackground($)
  }
}

// Walks every scene in turn, so each animation can be seen without a task
// that happens to raise it; the session's own scenes wait until it is through.
// Between turns nothing ticks, so the demo starts the tick itself; the crab
// at rest afterwards stops it again. Near its end a sample crew comes to work,
// which opens the pane, and the demo closes it again after if it opened it.
async function playDemo($: EngineInterface): Promise<void> {
  // A demo started again drops the crew of the one before.
  endDemoCrew($)
  flush()
  let index = 0
  paint($, DEMO[0] ?? 'idle', DEMO_DETAIL)
  await startTicking($)

  const end = () => {
    demo?.cancel()
    demo = undefined
    endDemoCrew($)
    restore($)
  }

  const crewUp = async () => {
    demoStarted = await $.clock.now()
    isDemoPane = !(await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE)
    await freshenPane($)
    await $.ui.open({ id: PANE, title: PANE_TITLE }).catch(() => undefined)
    demoCrewClock = $.clock.every(CREW_CLOCK_MS, () => {
      void freshenPane($).catch(() => undefined)
    })
  }

  const step = () => {
    index += 1
    const activity = DEMO[index]

    if (activity === undefined) {
      end()

      return
    }

    paint($, activity, DEMO_DETAIL)

    if (activity === 'delegating') {
      void crewUp().catch(() => undefined)
    }

    demo = $.clock.after(activity === 'delegating' ? DEMO_CREW_MS : DEMO_MS, step)
  }

  demo = $.clock.after(DEMO_MS, step)
}

// Stops the demo and takes its sample crew off, closing the pane if the demo
// opened it.
function endDemoCrew($: EngineInterface): void {
  demo?.cancel()
  demo = undefined
  demoCrewClock?.cancel()
  demoCrewClock = undefined
  demoStarted = undefined
  const isClosed = isDemoPane
  isDemoPane = false
  void update($, demoCrew, () => null)
    .then(() => (isClosed ? $.ui.close({ id: PANE }) : undefined))
    .catch(() => undefined)
}

// A list with the id taken out, or put in where it was not.
const toggled = (list: readonly string[], id: string): string[] =>
  list.includes(id) ? list.filter(one => one !== id) : [...list, id]

type Measured = {
  context: { percent?: number; tokens?: number; window?: number }
  rateLimits: readonly { kind: string; percentUsed: number }[]
  cost?: { usd: number }
}

// Takes a measurement of the session over into the meter, redrawing the band
// only when a figure the shell or its details show has moved. The turn's cost
// is what the session gained since the turn began; with no start to go by,
// as after a reload, it stays as it was.
async function gauge($: EngineInterface, measured: Measured): Promise<void> {
  const used = (kind: string) => {
    const limit = measured.rateLimits.find(one => one.kind === kind)

    return limit === undefined ? null : Math.round(limit.percentUsed)
  }
  const before = await read($, meter)
  const session = measured.cost?.usd ?? null
  const turn = session === null ? null : turnFrom === undefined ? before.turn : Math.max(0, session - turnFrom)
  const now: Meter = {
    context: measured.context.percent ?? null,
    tokens: measured.context.tokens ?? null,
    window: measured.context.window ?? null,
    fiveHour: used('five_hour'),
    week: used('seven_day'),
    session,
    turn,
  }

  if ((Object.keys(now) as (keyof Meter)[]).some(key => before[key] !== now[key])) {
    await update($, meter, () => now)
  }
}

// Reads the session's figures afresh, as after a response: the cost grows
// with each one, and session.measure comes only once the turn is over.
function regauge($: EngineInterface): void {
  void $.session
    .usage()
    .then(usage => gauge($, usage))
    .catch(() => undefined)
}

// Readings spelled out as a small table: the labels dim in one column, the
// figures bold in the next, so the figures line up. A line with no figure is
// a note under the table.
function readings(
  table: Elements['terminal'] | Elements['desktop'] | Elements['vscode'],
  lines: readonly { label: string; value: string }[],
) {
  const { Box, Text } = table

  if (lines.length === 0) {
    return undefined
  }

  return (
    <Box flexDirection="row" gap={2} flexShrink={0}>
      <Box flexDirection="column" flexShrink={0}>
        {lines.map(line => (
          <Text dimColor>{line.label}</Text>
        ))}
      </Box>
      <Box flexDirection="column" alignItems="flex-end" flexShrink={0}>
        {lines.map(line => (
          <Text bold>{line.value === '' ? ' ' : line.value}</Text>
        ))}
      </Box>
    </Box>
  )
}

// The line under the label: a short one on one line and cut at the edge, a
// long one wrapped onto as many rows as it needs. No room is set aside for a
// second row, which would stand empty under a long one that fits on one.
function detailLine(table: Elements['terminal'] | Elements['desktop'], detail: string) {
  const { Text } = table

  return (
    <Text dimColor wrap={detail.length <= ONE_LINE ? 'truncate-end' : 'wrap'}>
      {detail === '' ? ' ' : detail}
    </Text>
  )
}

function terminalTree(
  table: Elements['terminal'],
  shown: Scene,
  tick: number,
  gauges: Gauges | undefined,
  watch: Watch,
) {
  const { Box, Button, Text } = table
  const { activity, detail } = shown
  const rows = sceneRows(activity, tick)
  // The crew stands over the meter, on the line it leaves free, with Watch
  // crew under it: a column of its own beside the meter would cut the scene's
  // words short in a terminal of everyday width.
  const crew = watch.band === undefined ? undefined : (
    <Box flexDirection="row" gap={1}>
      {watch.band.crabs.slice(0, BAND_CREW).map(({ colour, phase }) => (
        <Box flexDirection="row">
          <Text color={colour}>{CREW_GLYPH}</Text>
          {phase === 'done' && <Text color="success">✓</Text>}
          {phase === 'failed' && <Text color="error">!</Text>}
        </Box>
      ))}
      {watch.band.crabs.length > BAND_CREW && <Text dimColor>{`+${watch.band.crabs.length - BAND_CREW}`}</Text>}
    </Box>
  )

  return (
    <Box flexDirection="row" gap={2} width="100%">
      <Box flexDirection="column" flexShrink={0}>
        {rows.crab.map((row, index) => crabRow(table, row, index, 'claude'))}
      </Box>
      <Box flexDirection="column" flexShrink={0}>
        {rows.prop.map(row => (
          <Text dimColor>{row === '' ? ' ' : row}</Text>
        ))}
      </Box>
      <Box flexDirection="column" flexGrow={1}>
        {detail.length <= ONE_LINE && <Text> </Text>}
        <Text bold wrap="truncate-end">
          {LABELS[activity]}
        </Text>
        {detailLine(table, detail)}
      </Box>
      {(watch.band !== undefined || gauges?.isDrawn === true) && (
        <Box flexDirection="column" flexShrink={0}>
          {crew === undefined ? <Text> </Text> : crew}
          {gauges?.isDrawn === true && <Text color="claude">{meterRow(gauges.meter)}</Text>}
          {watch.isOffered && (
            <Button key={WATCH} onPress={() => undefined}>
              {WATCH_LABEL}
            </Button>
          )}
        </Box>
      )}
      {gauges?.isDetailed === true && readings(table, meterLines(gauges.meter, gauges.format))}
      {gauges?.isCosted === true && readings(table, costLines(gauges.meter))}
    </Box>
  )
}

function desktopTree(
  table: Elements['desktop'] | Elements['vscode'],
  shown: Scene,
  gauges: Gauges | undefined,
  watch: Watch,
) {
  const { Box, Button, Svg, Text } = table
  const row = watch.band === undefined ? undefined : crewSvg(watch.band)
  const { activity, detail } = shown
  const label = LABELS[activity]

  // The desktop draws the band's drawings afresh whenever the pane redraws,
  // every second while a crew works: they are drawn as far in as they have
  // been running, since the scene began.
  return (
    <Box flexDirection="row" alignItems="center" gap={2} width="100%">
      <Box flexDirection="row" gap={0} flexShrink={0}>
        <Svg source={resumed(crabSvg(activity), (watch.now - watch.since) / 1000)} alt="The Claude crab" width={CRAB_WIDTH} height={SCENE_HEIGHT} />
        <Svg
          source={resumed(propSvg(activity), (watch.now - watch.since) / 1000)}
          alt={detail === '' ? label : `${label}: ${detail}`}
          width={PROP_WIDTH}
          height={SCENE_HEIGHT}
        />
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
        {/* One row each, so the band keeps its height: Text has no limit on its
            rows, and a column made narrow by the readings would wrap a long
            command onto many rows. The prop already shows what Claude does. */}
        <Text bold wrap="truncate-end">
          {label}
        </Text>
        {detail !== '' && (
          <Text dimColor wrap="truncate-end">
            {detail}
          </Text>
        )}
      </Box>
      {row !== undefined && watch.band !== undefined && (
        <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
          <Svg
            source={resumed(row.svg, (watch.now - watch.band.since) / 1000)}
            alt={`A crew of ${watch.band.crabs.length}`}
            width={row.width}
            height={row.height}
          />
          {watch.isOffered && (
            <Button key={WATCH} onPress={() => undefined}>
              {WATCH_LABEL}
            </Button>
          )}
        </Box>
      )}
      {gauges?.isDrawn === true && (
        <Svg source={meterSvg(gauges.meter)} alt={meterAlt(gauges.meter)} width={meterWidth(gauges.meter)} height={SCENE_HEIGHT} />
      )}
      {gauges?.isDetailed === true && readings(table, meterLines(gauges.meter, gauges.format))}
      {gauges?.isCosted === true && readings(table, costLines(gauges.meter))}
    </Box>
  )
}

// Keeps a switch's new value for the next sessions, and hands it back.
async function keep<T>($: EngineInterface, key: string, value: T): Promise<T> {
  await $.store.set(key, value).catch(() => undefined)

  return value
}

// The value an earlier session kept for a switch, or undefined. A switch this
// session set already (its version above 0) gets none, so a reload changes
// nothing; nor does a value the switch cannot take.
async function kept<T>($: EngineInterface, key: string, version: number, isValue: (value: unknown) => value is T): Promise<T | undefined> {
  if (version > 0) {
    return undefined
  }

  const value = await $.store.get(key).catch(() => undefined)

  return isValue(value) ? value : undefined
}

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isFormat = (value: unknown): value is ContextFormat => FORMATS.includes(value as ContextFormat)

// $.state.get and update take each switch as written, so each has its own lines.
async function recall($: EngineInterface): Promise<void> {
  const hidden = await kept($, 'isHidden', (await $.state.get(HIDDEN)).version, isBoolean)
  const metered = await kept($, 'isMetered', (await $.state.get(METERED)).version, isBoolean)
  const detailed = await kept($, 'isDetailed', (await $.state.get(DETAILED)).version, isBoolean)
  const costedVersion = (await $.state.get(COSTED)).version
  // Before the cost had a switch of its own, it showed with the details: a
  // person who kept those on keeps seeing it.
  const costed = (await kept($, 'isCosted', costedVersion, isBoolean)) ?? (costedVersion === 0 ? (detailed ?? (await read($, isDetailed))) : undefined)
  const format = await kept($, 'contextFormat', (await $.state.get(FORMAT)).version, isFormat)
  const raw = await kept($, 'isRaw', (await $.state.get(RAW)).version, isBoolean)

  if (hidden !== undefined) {
    await update($, isHidden, () => hidden)
  }

  if (metered !== undefined) {
    await update($, isMetered, () => metered)
  }

  if (detailed !== undefined) {
    await update($, isDetailed, () => detailed)
  }

  if (costed !== undefined) {
    await update($, isCosted, () => costed)
  }

  if (format !== undefined) {
    await update($, contextFormat, () => format)
  }

  if (raw !== undefined) {
    await update($, isRaw, () => raw)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description:
        'Hide or show the crab; "demo" plays every scene, "meter" shows or hides the shell, "details" the readings in figures, "cost" what the session costs, "context percent|tokens|both" how the readings show the context, "commands" shows commands as typed, "crew" opens or closes the Crab crew pane',
      argumentHint: '[demo|meter|details|cost|context percent|tokens|both|commands|crew]',
    })

    await recall($)

    // A reload in the middle of a turn finds the turn's scene in place and
    // leaves it; only a scene that was on its way to rest is put to rest.
    const stored = await read($, scene)

    if (stored.activity === 'done' || stored.activity === 'error') {
      show($, 'idle')
    }

    // Nor does it know the crew is at work: the cards' time goes on again.
    if (isCrewWorking(await read($, crew))) {
      startCrewClock($)
    }

    // The figures the session already has; later ones come with session.measure.
    void $.session
      .usage()
      .then(usage => gauge($, usage))
      .catch(() => undefined)

    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const argument = e.args.trim().split(/\s+/).join(' ')

    if (argument === 'crew') {
      // A pane hidden behind another is brought forward, not closed.
      if ((await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE && pane.isShown)) {
        await $.ui.close({ id: PANE }).catch(() => undefined)

        return { text: 'The Crab crew pane is closed. /crab-cam crew opens it again.' }
      }

      await $.ui.open({ id: PANE, title: PANE_TITLE }).catch(() => undefined)

      return { text: 'The Crab crew pane is open: a card for every subagent Claude puts to work.' }
    }

    if (argument === 'demo') {
      await keep($, 'isHidden', await update($, isHidden, () => false))
      await playDemo($)

      return {
        text: `The crab plays all ${DEMO.length} scenes, ${DEMO_MS / 1000} seconds each, with a sample crew in the Crab crew pane near the end.`,
      }
    }

    if (argument === 'meter') {
      const metered = await keep($, 'isMetered', await update($, isMetered, value => !value))

      return {
        text: metered
          ? 'The shell is back at the right of the band. Everything fills as it is used: the ribs with the context, the row of five pearls with the 5-hour limit, the seven smaller ones below it with the week.'
          : 'The shell is gone. /crab-cam meter puts it back.',
      }
    }

    if (argument === 'details') {
      const detailed = await keep($, 'isDetailed', await update($, isDetailed, value => !value))

      return {
        text: detailed
          ? 'The readings are spelled out in figures. /crab-cam details hides them again.'
          : 'The readings in figures are gone. /crab-cam details puts them back.',
      }
    }

    if (argument === 'cost') {
      const costed = await keep($, 'isCosted', await update($, isCosted, value => !value))

      return {
        text: costed
          ? 'The band shows what the session and the turn cost. /crab-cam cost hides it again.'
          : 'The cost is gone. /crab-cam cost puts it back.',
      }
    }

    if (argument === 'context' || argument.startsWith('context ')) {
      const asked = argument.slice('context'.length).trim()
      const hint = (await read($, isDetailed)) ? '' : ' /crab-cam details shows the readings.'

      if (!isFormat(asked)) {
        return {
          text: `The readings show the context as ${FORMAT_WORDS[await read($, contextFormat)]}. To change it, add percent, tokens or both to /crab-cam context.`,
        }
      }

      await keep($, 'contextFormat', await update($, contextFormat, () => asked))

      return { text: `The readings show the context as ${FORMAT_WORDS[asked]}.${hint}` }
    }

    if (argument === 'commands') {
      const raw = await keep($, 'isRaw', await update($, isRaw, value => !value))

      return {
        text: raw
          ? 'Commands now show as typed. /crab-cam commands goes back to describing what they do.'
          : 'Commands are described by what they do again. /crab-cam commands shows them as typed.',
      }
    }

    const hidden = await keep($, 'isHidden', await update($, isHidden, value => !value))

    return { text: hidden ? 'The crab is hidden. Type /crab-cam to bring it back.' : 'The crab is back.' }
  })

  on('session.measure', async ($, e, next) => {
    await gauge($, e).catch(() => undefined)

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    stopTimers()
    isWorking = true
    isDesigning = false
    calls.clear()
    asking = undefined
    flush()
    show($, 'thinking')

    // The turn's cost counts from what the session has cost so far.
    turnFrom = undefined
    void $.session
      .usage()
      .then(usage => {
        turnFrom = usage.cost?.usd

        return gauge($, usage)
      })
      .catch(() => undefined)

    await startTicking($)

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const helper = e.agentId

    if (helper !== undefined) {
      noteHelper($, helper)
      enlist($, helper)
      const done = yield* next(e)
      const { usage } = done
      // What it has in hand: the whole prompt, cached or not, and the reply.
      const tokens =
        usage === null
          ? null
          : usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens + usage.output_tokens
      void changeCrew($, before =>
        amend(before, helper, member => ({ ...member, model: usage?.model ?? e.model, tokens: tokens ?? member.tokens })),
      )
      regauge($)

      return done
    }

    // A reload in the middle of a turn has no turn.start to go by.
    isWorking = true
    // The calls of this response whose arguments are still arriving and say
    // what the call is about, by block: the tool and what has arrived, until
    // it settles the scene.
    const arriving = new Map<number, { tool: string; json: string; activity?: Activity }>()
    // The briefs of this response being written, by block. Once one of its
    // crew has started, as when a call starts while the next is still being
    // written, the crab stays with the crew.
    const briefs = new Map<number, { tool: string; json: string }>()
    const atWork = new Set(helpers.keys())
    const brief = () => {
      if ([...helpers.keys()].every(id => atWork.has(id))) {
        briefedBefore = atWork
        show($, 'briefing', clip(briefLine([...briefs.values()])))
      }
    }
    const raw = await read($, isRaw)

    for await (const chunk of next(e)) {
      if (chunk.kind === 'thinking') {
        // Right after a tool the thinking is the short pause before the next
        // call: the tool's scene stays until the pause has lasted.
        if (muse === undefined && calls.size === 0) {
          show($, 'thinking')
        }
      } else if (chunk.kind === 'text' && chunk.text.trim() !== '') {
        stopMusing()
        show($, 'talking')
      } else if (chunk.kind === 'tool') {
        stopMusing()

        // What a command or an edit is about shows only in its arguments: the
        // scene waits for enough of them, rather than passing through a
        // generic one.
        if (isBrief(chunk.name)) {
          briefs.set(chunk.index, { tool: chunk.name, json: '' })
          brief()
        } else if (isToldByArgs(chunk.name)) {
          arriving.set(chunk.index, { tool: chunk.name, json: '' })
        } else {
          show($, activityOf(chunk.name))
        }
      } else if (chunk.kind === 'input') {
        const briefed = briefs.get(chunk.index)

        if (briefed !== undefined) {
          const line = briefLine([...briefs.values()])
          briefs.set(chunk.index, { ...briefed, json: briefed.json + chunk.json })

          if (briefLine([...briefs.values()]) !== line) {
            brief()
          }

          yield chunk
          continue
        }

        const before = arriving.get(chunk.index)

        if (before !== undefined) {
          const json = before.json + chunk.json
          const activity = before.activity ?? activityOfStreaming(before.tool, json, isDesigning)
          const detail = activity === undefined ? '' : detailOfStreaming(before.tool, json, raw)

          // The scene shows as soon as it is settled, and what it is about
          // as soon as that is in: a command's description comes after the
          // command, which may be seconds later.
          if (detail === '') {
            arriving.set(chunk.index, { tool: before.tool, json, activity })
          } else {
            arriving.delete(chunk.index)
          }

          if (activity !== undefined && (before.activity === undefined || detail !== '')) {
            show($, activity, detail)
          }
        }
      }

      yield chunk
    }

    regauge($)
  })

  on('tool.call', async ($, e, next) => {
    const args = e as unknown as Readonly<Record<string, unknown>>

    const helper = e.agentId

    if (helper !== undefined) {
      const isOwnWork = !isHandback(e.tool)
      const activity = activityOf(e.tool, args)
      noteHelper($, helper, isOwnWork ? { activity } : {})
      enlist($, helper)

      // A card names what a call was about as the call has it: the command a
      // step ran rather than what it was for, so it reads as done.
      if (isOwnWork) {
        const detail = detailOf(e.tool, args, true)
        void changeCrew($, (before, now) => amend(before, helper, member => step(member, activity, detail, now)))
      }

      const ran = await next(e)

      if (ran.deny === undefined && ran.isError !== true) {
        heardCall($, { tool: e.tool, toolUseId: e.tool_use_id, owner: helper }, args, ran.result)
      }

      return ran
    }

    if (e.tool === 'Workflow') {
      calledWorkflow($, workflowNameOf(args))
    }

    isDesigning ||= opensDesign(e.tool, args)
    // A brief's call runs as soon as it is written, while the next may still
    // be: the crab goes on briefing until one of the crew starts.
    const isBriefing = isBrief(e.tool) && current?.activity === 'briefing'
    const activity = isBriefing ? 'briefing' : activityOf(e.tool, args, isDesigning)
    const detail = isBriefing ? (current?.detail ?? '') : detailOf(e.tool, args, await read($, isRaw))
    let hasFailed = false
    calls.set(e.tool_use_id, { tool: e.tool, activity, detail })
    stopMusing()
    show($, activity, detail, HOLD_MS)

    try {
      const ran = await next(e)
      hasFailed = ran.deny === undefined && ran.isError === true

      if (ran.deny === undefined && !hasFailed) {
        heardCall($, { tool: e.tool, toolUseId: e.tool_use_id }, args, ran.result)
      }

      return ran
    } finally {
      calls.delete(e.tool_use_id)
      const wasAsked = asking === e.tool_use_id

      if (wasAsked) {
        asking = undefined
      }

      // A call that returns once its turn is over, as on an interrupt, says
      // nothing of the session any more.
      if (isWorking) {
        if (hasFailed) {
          show($, 'error', detail, ERROR_HOLD_MS)
        }

        // A dialog still open for another call keeps the crab.
        if (asking === undefined) {
          if (calls.size > 0) {
            resume($)
          } else {
            if (wasAsked && !hasFailed) {
              show($, activity, detail)
            }

            museLater($)
          }
        }
      }
    }
  })

  // The permission check puts a call to the person, or in auto mode to its
  // classifier first: a dialog opens only once the classifier is out of the
  // way. A subagent's call is not the main loop's.
  on('tool.check', async ($, e, next) => {
    const result = await next(e)
    const id = e.tool_use_id

    if (result.decision === 'ask' && id !== undefined && calls.has(id)) {
      stopAsking(id)
      askLater.set(
        id,
        $.clock.after(ASK_AFTER_MS, () => {
          askLater.delete(id)

          if (calls.has(id)) {
            ask($, id, e.tool)
          }
        }),
      )
    }

    return result
  })

  // The classifier answers in the person's place; only when it gives no
  // verdict is the person asked after all. A build before `tool.judge`
  // refuses a module that names it, so a glob hears it: on such a build
  // `next.event` is never `tool.judge` and the glob only passes calls on.
  // No glob hears `tool.run`, so when the person answers, the crab stays on
  // the permission scene until the call returns.
  on('tool.*', async ($, e, next) => {
    if (next.event !== 'tool.judge' || !next.is('tool.judge', e)) {
      return next(e)
    }

    if (!calls.has(e.tool_use_id)) {
      return next(e)
    }

    stopAsking(e.tool_use_id)
    const result = await next(e)
    const call = calls.get(e.tool_use_id)

    if (call === undefined) {
      return result
    }

    if (result.decision === 'ask') {
      ask($, e.tool_use_id, e.tool)
    } else if (asking === e.tool_use_id) {
      // The classifier took longer than the crab waits, and settled the
      // call without a dialog: the crab goes back to what the call does.
      asking = undefined
      show($, call.activity, call.detail)
    }

    return result
  })

  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined || e.trigger === 'precompute') {
      return next(e)
    }

    // A compaction queued behind a turn starts as it ends: the rest that turn
    // had coming would otherwise put the crab to rest in the middle of it.
    stopTimers()
    isCompacting = true
    show($, 'compacting', '', HOLD_MS)

    try {
      return await next(e)
    } finally {
      isCompacting = false
      restore($)
    }
  })

  // The call that starts a helper says what it is for, from the moment it
  // starts. A workflow starts its agents the same way, under the labels it
  // gave them, and says so; the engine lists a subagent and never a
  // workflow's agent, which tells the two apart where it does not.
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)

    const id = started.agentId

    if (id !== undefined) {
      resumedHelper(id)
      // A workflow's agent says so; a fork is not listed either, and is the
      // model's own.
      const isWorkflowAgent = e.workflow !== undefined
      const listed = e.fork || isWorkflowAgent || !isWorkflowAfoot ? undefined : await $.agent.list().catch(() => undefined)
      const isWorkflows = isWorkflowAgent || (listed !== undefined && !listed.some(agent => agent.id === id))
      const about = e.description !== '' ? e.description : isWorkflows ? null : e.subagentType
      noteHelper($, id, about === null ? {} : { about })
      enlist($, id)
      // One taken for a fork before the engine listed it joins again.
      void changeCrew($, (before, now) =>
        amend(join(before, id, now, [], true).crew, id, member => ({
          ...member,
          group: isWorkflows ? 'workflow' : 'subagent',
          about,
          type: e.subagentType || member.type,
          model: member.model ?? started.model,
        })),
      )
    }

    return started
  })

  // A helper's own turn ends once, whether it answered, failed or was stopped.
  on('turn.complete', ($, e, next) => {
    const helper = e.agentId

    if (helper !== undefined) {
      dropHelper($, helper)
      endResumed($, helper)
      const hasFailed = e.isAborted || e.reason !== 'answer'
      void changeCrew($, (before, now) => amend(before, helper, member => finish(member, hasFailed, now)))

      return next(e)
    }

    // What the turn left running in the background is counted again at its end.
    heardBackground($)
    stopTimers()
    isWorking = false
    calls.clear()
    asking = undefined
    // Nothing of the turn shows once it is over.
    flush()

    // With helpers still at work the turn is not done: the crab stays on
    // them until they return.
    if (e.isAborted || helpers.size > 0) {
      settle($)
    } else {
      // A refusal or an API error ended the turn too, but nothing is done.
      show($, e.reason === 'answer' ? 'done' : 'error')
      rest = $.clock.after(REST_AFTER_MS, () => {
        rest = undefined

        if (!isWorking) {
          settle($)
        }
      })
    }

    return next(e)
  })

  // `/clear`, `/resume` and the end of the session: what the crab knew of the
  // conversation is gone with it.
  on('session.end', ($, e, next) => {
    stopTimers()
    stopTicking()
    demo?.cancel()
    demo = undefined
    demoCrewClock?.cancel()
    demoCrewClock = undefined
    demoStarted = undefined
    isDemoPane = false
    flush()
    isWorking = false
    isDesigning = false
    calls.clear()
    asking = undefined
    // A new session's cost starts over, and the next start reads it afresh.
    turnFrom = undefined
    void update($, meter, before => ({ ...before, session: null, turn: null })).catch(() => undefined)
    lingering = []
    helpers.clear()
    helperBeat?.cancel()
    helperBeat = undefined
    isHelperLineStale = false
    enlisted.clear()
    finished.clear()
    upcoming = []
    runningWorkflows = []
    isWorkflowAfoot = false
    isRunCalled = false
    stopCrewClock()
    void changeCrew($, () => NO_CREW)
    void update($, demoCrew, () => null).catch(() => undefined)
    paint($, 'idle', '')

    return next(e)
  })

  // A background task's end comes as a notification of its own, as a turn of
  // its own or delivered into a running one.
  on('prompt.submit', ($, e, next) => {
    if (e.origin?.kind === 'task-notification') {
      endBackground($, endedTaskIds(e.text))
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) {
      return next(e)
    }

    const shown = await read($, scene)
    const parts = { isDrawn: await read($, isMetered), isDetailed: await read($, isDetailed), isCosted: await read($, isCosted) }
    const gauges: Gauges | undefined =
      parts.isDrawn || parts.isDetailed || parts.isCosted
        ? { ...parts, meter: await read($, meter), format: await read($, contextFormat) }
        : undefined
    // A crew at work stands beside the crab, and can be watched until its pane
    // is on screen. The band reads the crew, so that it is drawn again on every
    // tick: the desktop draws the band's drawings again whenever the pane is,
    // and from a band drawn earlier they would jump back to where they were.
    const band = bandOf((await read($, demoCrew)) ?? (await read($, crew)))
    const isOut = band.crabs.some(crab => crab.phase === 'working')
    // Where no clock answers, the drawings start where they would anyway.
    const now = await $.clock.now().catch(() => drawn?.at ?? 0)
    drawn = drawn?.activity === shown.activity ? drawn : { activity: shown.activity, at: now }
    const watch: Watch = {
      band: isOut ? band : undefined,
      isOffered: isOut && !(await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE && pane.isShown),
      now,
      since: drawn.at,
    }

    if (e.surface === 'terminal') {
      return terminalTree($.ui.resolve(e), shown, await read($, frame), gauges, watch)
    }

    // VS Code draws the same tree as the desktop: it has every element it uses.
    if (e.surface === 'desktop' || e.surface === 'vscode') {
      return desktopTree($.ui.resolve(e), shown, gauges, watch)
    }

    return next(e)
  })

  // The demo's sample crew stands in for the real one while it plays.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const shown = (await read($, demoCrew)) ?? (await read($, crew))

    return crewTree($.ui.resolve(e), e.surface, shown, await read($, crewView), await read($, frame), await $.clock.now())
  })

  // The band's Watch crew opens the pane, and the band is drawn again without
  // it. A card's steps unfold and fold again, and so does a group.
  on('ui.press', { plugin: 'crab-cam' }, async ($, e, next) => {
    const [steps, group] = [stepsKey(''), groupKey('')]

    if (e.element === WATCH) {
      await $.ui.open({ id: PANE, title: PANE_TITLE }).catch(() => undefined)
      $.ui.invalidate('ui.render')

      return { element: e.element }
    }

    if (e.element.startsWith(steps)) {
      const id = e.element.slice(steps.length)
      await update($, crewView, view => ({ ...view, open: toggled(view.open, id) }))

      return { element: e.element }
    }

    if (e.element.startsWith(group)) {
      const key = e.element.slice(group.length)
      await update($, crewView, view => ({ ...view, folded: toggled(view.folded, key) }))

      return { element: e.element }
    }

    return next(e)
  })
}
