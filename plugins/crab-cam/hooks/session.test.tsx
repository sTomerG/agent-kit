import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = {
  plugin: 'crab-cam',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 8, bodyColumns: 120, scroll: { offset: 0, bodyRows: 8 }, view: {} },
  surface: 'desktop',
} as const
const ENGINE = { plugin: 'engine', tier: 'core' } as const

// What the engine answers beneath the mod in a session with nothing else in it.
function session(on: On): MockClock {
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  return mock.clock(on)
}

// The notification that a background task is over.
const taskEnds = ($: Engine, taskId: string, status = 'completed') =>
  $.prompt.submit({
    text: `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>c</tool-use-id>\n<status>${status}</status>\n<summary>Background command finished</summary>\n</task-notification>`,
    origin: { kind: 'task-notification' },
    wait: false,
  })

// A command the engine sends to the background, with the id of its task.
const BACKGROUND = {
  result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' },
} as const

async function spawn($: Engine, description: string): Promise<void> {
  await $.agent.spawn({
    tool_use_id: `call-${description}`,
    prompt: 'x',
    description,
    subagentType: 'general-purpose',
    provider: ENGINE,
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
  })
}

// Whether the band says this now.
async function says($: Engine, text: RegExp): Promise<boolean> {
  const ui = await $.ui.mount(BAND)
  const found = await ui.find({ type: 'Text', text })
  await ui.unmount()

  return found !== undefined
}

test('a turn that leaves a command running ends on waiting, not on rest, until the command is through', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => BACKGROUND)

  await $.turn.start({ text: 'build it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'make build', description: 'Build', run_in_background: true })
  await $.turn.complete({ answer: 'Started.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  expect(await says($, /Done!/)).toBe(true)

  await clock.advance(9000)
  expect(await says($, /waiting on a background task/)).toBe(true)
  expect(await says($, /make build/)).toBe(true)

  // A notification that the task is still at it ends nothing.
  await taskEnds($, 'b1', 'running')
  await clock.advance(1500)
  expect(await says($, /waiting on a background task/)).toBe(true)

  await taskEnds($, 'b1')
  await clock.advance(1500)
  expect(await says($, /resting/)).toBe(true)
})

test('a command the person sends to the background keeps the crab waiting on it too', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: { ...BACKGROUND.result, backgroundedByUser: true } }))

  await $.turn.start({ text: 'serve it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'npm run dev' })
  await $.turn.complete({ answer: 'Serving.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(9000)
  expect(await says($, /npm run dev/)).toBe(true)
})

test('a background command Claude stops leaves the crab to rest', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => BACKGROUND)
  on('tool.call', { tool: 'TaskStop' }, () => ({ result: { message: 'stopped', task_id: 'b1', task_type: 'local_bash' } }))

  await $.turn.start({ text: 'build it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'make build', run_in_background: true })
  await $.tool.call({ tool: 'TaskStop', tool_use_id: 's', task_id: 'b1' })
  await $.turn.complete({ answer: 'Stopped.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(9000)
  expect(await says($, /resting/)).toBe(true)
})

test('a turn with nothing left running ends on rest', async ($, on) => {
  const clock = session(on)

  await $.turn.start({ text: 'hello', turnId: 't1' })
  await $.turn.complete({ answer: 'Hi.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(9000)
  expect(await says($, /resting/)).toBe(true)
})

test('a note from a plugin that comes as a task notification ends no task', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => BACKGROUND)

  await $.turn.start({ text: 'build it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'make build', run_in_background: true })
  await $.turn.complete({ answer: 'Started.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await $.prompt.submit({
    text: '<task-notification>\nsome-plugin: a note for the person.\n</task-notification>',
    origin: { kind: 'task-notification' },
    wait: false,
  })
  await clock.advance(9000)
  expect(await says($, /make build/)).toBe(true)
})

test('a compaction queued behind a turn tidies up until it is through, not rest', async ($, on) => {
  let finish: () => void = () => undefined
  const isCompacted = new Promise<void>(resolve => {
    finish = resolve
  })
  on('session.compact', async () => {
    await isCompacted

    return { messages: [{ role: 'user', text: 'The summary.', toolUses: [] }] }
  })
  const clock = session(on)

  await $.turn.start({ text: 'hello', turnId: 't1' })
  await $.turn.complete({ answer: 'Hi.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  const compacting = $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'hello', toolUses: [] }] })
  await clock.advance(30000)
  expect(await says($, /tidying up its memory/)).toBe(true)

  finish()
  await compacting
  await clock.advance(3000)
  expect(await says($, /resting/)).toBe(true)
})

test('a turn an API error ended is not done', async ($, on) => {
  session(on)

  await $.turn.start({ text: 'hello', turnId: 't1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'error' })
  expect(await says($, /went wrong/)).toBe(true)
})

test("the band's drawings go on where they were when drawn again, from when the scene began", async ($, on) => {
  const clock = session(on)
  let finish = (): void => undefined
  on('tool.call', { tool: 'Read' }, () => new Promise(resolve => (finish = () => resolve({ result: 'ok' }))))

  await $.turn.start({ text: 'read it', turnId: 't1' })
  const read = $.tool.call({ tool: 'Read', tool_use_id: 'r', file_path: '/repo/notes.md' })
  await clock.advance(0)
  const crabAt = async () => {
    const ui = await $.ui.mount(BAND)
    const crab = await ui.find({ type: 'Svg', alt: 'The Claude crab' })
    await ui.unmount()

    return String(crab?.props.source)
  }
  expect(await crabAt()).toContain('begin="0s"')
  await clock.advance(2500)
  expect(await crabAt()).toContain('begin="-2.5s"')

  finish()
  await read
})

test('a long call keeps the crab once a short one beside it returns', async ($, on) => {
  const clock = session(on)
  let finish = (): void => undefined
  on('tool.call', { tool: 'Agent' }, () => new Promise(resolve => (finish = () => resolve({ result: 'ok' }))))
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))

  await $.turn.start({ text: 'review it', turnId: 't1' })
  const helper = $.tool.call({ tool: 'Agent', tool_use_id: 'a', description: 'Review the diff', prompt: 'x' })
  await clock.advance(0)
  await $.tool.call({ tool: 'Read', tool_use_id: 'r', file_path: '/repo/notes.md' })
  await clock.advance(3000)
  expect(await says($, /running a crew/)).toBe(true)

  finish()
  await helper
})

test('a call that returns after its turn was interrupted leaves the crab at rest', async ($, on) => {
  const clock = session(on)
  let finish = (): void => undefined
  on('tool.call', { tool: 'Bash' }, () => new Promise(resolve => (finish = () => resolve({ result: 'stopped', isError: true }))))

  await $.turn.start({ text: 'run it', turnId: 't1' })
  const command = $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'sleep 600' })
  await clock.advance(0)
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1', reason: 'aborted' })
  finish()
  await command
  await clock.advance(5000)
  expect(await says($, /resting/)).toBe(true)
})

test('a long command shows its scene while it is still being written', async ($, on) => {
  const clock = session(on)
  let finish = (): void => undefined
  on('turn.step', async function* (_, e) {
    yield { kind: 'tool', index: 0, id: 'c', name: 'Bash' }
    yield { kind: 'input', index: 0, json: '{"command": "cat > notes.ts <<' }
    yield { kind: 'input', index: 0, json: "'EOF'\\nA long file" }
    await new Promise<void>(resolve => (finish = resolve))

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage: null }
  })

  await $.turn.start({ text: 'write the notes', turnId: 't1' })
  const step = (async () => {
    for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 })) {
      // The chunks reach the mod on their way here.
    }
  })()
  await clock.advance(0)
  expect(await says($, /writing code/)).toBe(true)

  finish()
  await step
})

// A turn whose response writes these calls, holding on each block until let go.
function writes(on: On, blocks: readonly { name: string; json: string }[]): () => void {
  const gates: (() => void)[] = []
  on('turn.step', async function* (_, e) {
    for (const [index, { name, json }] of blocks.entries()) {
      yield { kind: 'tool', index, id: `c${index}`, name }
      yield { kind: 'input', index, json }
      await new Promise<void>(resolve => gates.push(resolve))
    }

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage: null }
  })

  return () => gates.shift()?.()
}

async function respond($: Engine): Promise<void> {
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 })) {
    // The chunks reach the mod on their way here.
  }
}

test("a subagent's brief being written shows Claude briefing its crew, by the task", async ($, on) => {
  const clock = session(on)
  const goOn = writes(on, [{ name: 'Agent', json: '{"description": "Build hook 1", "prompt": "Draw the' }])

  await $.turn.start({ text: 'build the hook', turnId: 't1' })
  const step = respond($)
  await clock.advance(0)
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /briefing its crew/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^Build hook 1$/ })).toBeDefined()
  await ui.unmount()

  goOn()
  await step
})

test('briefs for two subagents are counted, and the crew is at work once one of them starts', async ($, on) => {
  const clock = session(on)
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'h1' }))
  on('agent.list', () => ({ value: [] }))
  const goOn = writes(on, [
    { name: 'Agent', json: '{"description": "Build hook 1", ' },
    { name: 'Agent', json: '{"description": "Build hook 2", ' },
  ])

  await $.turn.start({ text: 'build both hooks', turnId: 't1' })
  const step = respond($)
  await clock.advance(0)
  goOn()
  await clock.advance(0)
  expect(await says($, /^briefing 2 subagents$/)).toBe(true)

  goOn()
  await step
  await spawn($, 'Build hook 1')
  await clock.advance(3000)
  expect(await says($, /running a crew/)).toBe(true)
})

test("a brief's call run while the next is written keeps Claude briefing its crew", async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'ok' }))
  const goOn = writes(on, [
    { name: 'Agent', json: '{"description": "Build hook 1", ' },
    { name: 'Agent', json: '{"description": "Build hook 2", ' },
  ])

  await $.turn.start({ text: 'build both hooks', turnId: 't1' })
  const step = respond($)
  await clock.advance(0)
  goOn()
  await clock.advance(0)
  // The first call runs while the second is still being written.
  await $.tool.call({ tool: 'Agent', tool_use_id: 'c0', description: 'Build hook 1', prompt: 'x' })
  await clock.advance(500)
  expect(await says($, /briefing its crew/)).toBe(true)

  goOn()
  await step
})

test('a brief written after one of its crew started leaves the crab with the crew', async ($, on) => {
  const clock = session(on)
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'h1' }))
  on('agent.list', () => ({ value: [] }))
  const goOn = writes(on, [
    { name: 'Agent', json: '{"description": "Build hook 1", ' },
    { name: 'Agent', json: '{"description": "Build hook 2", ' },
  ])

  await $.turn.start({ text: 'build both hooks', turnId: 't1' })
  const step = respond($)
  await clock.advance(0)
  // The first call starts while the second is still being written.
  await spawn($, 'Build hook 1')
  await clock.advance(3000)
  goOn()
  await clock.advance(0)
  expect(await says($, /running a crew/)).toBe(true)

  goOn()
  await step
})

test('the page of an artifact is designed, in the turn a design skill was loaded in', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Skill' }, () => ({ result: 'ok' }))
  on('tool.call', { tool: 'Write' }, () => ({ result: 'ok' }))

  await $.turn.start({ text: 'draw the tide table', turnId: 't1' })
  await $.tool.call({ tool: 'Skill', tool_use_id: 's', skill: 'artifact-design' })
  await clock.advance(1500)
  await $.tool.call({ tool: 'Write', tool_use_id: 'w', file_path: '/tmp/scratchpad/tide-table.html', content: '<title>' })
  await clock.advance(1500)
  expect(await says($, /is designing/)).toBe(true)
  expect(await says($, /tide-table\.html/)).toBe(true)
  await $.turn.complete({ answer: 'Drawn.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

  await $.turn.start({ text: 'now fix the site', turnId: 't2' })
  await $.tool.call({ tool: 'Write', tool_use_id: 'w2', file_path: '/repo/site/index.html', content: '<title>' })
  await clock.advance(1500)
  expect(await says($, /writing code/)).toBe(true)
})

test('a command shows what it does in plain words, where it says so', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ok' }))

  await $.turn.start({ text: 'check it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'a', command: 'git status --short', description: 'Show working tree status' })
  await clock.advance(0)
  expect(await says($, /Show working tree status/)).toBe(true)
  expect(await says($, /git status/)).toBe(false)

  await clock.advance(1500)
  await $.tool.call({ tool: 'Bash', tool_use_id: 'b', command: 'make build' })
  await clock.advance(1500)
  expect(await says($, /make build/)).toBe(true)
})

test('a long description stays whole over two lines, and is cut beyond them', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ok' }))
  const long = 'Create the v0.1.1 branch and search the crab-cam plugin for scene selection logic'

  await $.turn.start({ text: 'look', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'a', command: 'ls', description: long })
  await clock.advance(0)
  expect(await says($, new RegExp(`^${long}$`))).toBe(true)

  await clock.advance(1500)
  await $.tool.call({ tool: 'Bash', tool_use_id: 'b', command: 'ls', description: 'x'.repeat(200) })
  await clock.advance(1500)
  expect(await says($, /^x{139}…$/)).toBe(true)
})

test('a call still being written already says what it is about', async ($, on) => {
  const clock = session(on)
  let go = (): void => undefined
  on('turn.step', async function* (_, e) {
    yield { kind: 'tool', index: 0, id: 'w', name: 'Write' }
    yield { kind: 'input', index: 0, json: '{"file_path": "/repo/src/tide-table.ts", "content": "const' }
    await new Promise<void>(resolve => (go = resolve))
    yield { kind: 'tool', index: 1, id: 'c', name: 'Bash' }
    yield { kind: 'input', index: 1, json: '{"command": "git status --short && git log --oneline -3", ' }
    yield { kind: 'input', index: 1, json: '"description": "Show changed files"' }

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage: null }
  })

  await $.turn.start({ text: 'write it', turnId: 't1' })
  const step = (async () => {
    for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 })) {
      // The chunks reach the mod on their way here.
    }
  })()
  await clock.advance(0)
  expect(await says($, /writing code/)).toBe(true)
  expect(await says($, /^tide-table\.ts$/)).toBe(true)

  go()
  await step
  expect(await says($, /working with git/)).toBe(true)
  expect(await says($, /Show changed files/)).toBe(true)

})

test('commands shows a command as typed, and once more describes it again', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ok' }))
  const toggle = () =>
    $.command.run({
      command: 'crab-cam',
      args: 'commands',
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 120 },
    })

  await toggle()
  await $.turn.start({ text: 'check it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'a', command: 'git status --short', description: 'Show working tree status' })
  await clock.advance(0)
  expect(await says($, /git status --short/)).toBe(true)

  await toggle()
  await clock.advance(1500)
  await $.tool.call({ tool: 'Bash', tool_use_id: 'b', command: 'git log -3', description: 'Show the last three commits' })
  await clock.advance(1500)
  expect(await says($, /Show the last three commits/)).toBe(true)
})

test('the crew at work shows as how many there are and what they are doing', async ($, on) => {
  const clock = session(on)
  let finish = (): void => undefined
  on('tool.call', { tool: 'Agent' }, () => new Promise(resolve => (finish = () => resolve({ result: 'ok' }))))
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ok' }))
  on('tool.call', { tool: 'SubagentHandback' }, () => ({ result: 'ok' }))

  await $.turn.start({ text: 'review it', turnId: 't1' })
  const helper = $.tool.call({ tool: 'Agent', tool_use_id: 'a', description: 'Review the diff', prompt: 'x' })
  await clock.advance(0)
  expect(await says($, /Review the diff/)).toBe(true)

  await $.tool.call({ tool: 'Read', tool_use_id: 'r', file_path: '/repo/a.ts', agentId: 'h1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'b', command: 'npm test', agentId: 'h2' })
  await clock.advance(1500)
  expect(await says($, /running a crew/)).toBe(true)
  expect(await says($, /^crew of 2: 1 reading, 1 running tests$/)).toBe(true)

  await $.tool.call({ tool: 'SubagentHandback', tool_use_id: 's', agentId: 'h1' })
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 'h1', reason: 'answer', agentId: 'h1' })
  await clock.advance(1500)
  expect(await says($, /^crew of 1: running tests$/)).toBe(true)

  finish()
  await helper
})

test('a helper that outlives its turn keeps the crab at it until it is through', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'started' }))
  on('tool.call', { tool: 'Grep' }, () => ({ result: 'ok' }))

  await $.turn.start({ text: 'look into it', turnId: 't1' })
  await $.tool.call({ tool: 'Agent', tool_use_id: 'a', description: 'Look into it', prompt: 'x', run_in_background: true })
  await $.tool.call({ tool: 'Grep', tool_use_id: 'g', pattern: 'crab', agentId: 'h1' })
  await $.turn.complete({ answer: 'Started.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(1500)
  expect(await says($, /Done!/)).toBe(false)
  expect(await says($, /running a crew/)).toBe(true)

  await clock.advance(9000)
  expect(await says($, /^crew of 1: searching$/)).toBe(true)

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 'h1', reason: 'aborted', agentId: 'h1' })
  await clock.advance(1500)
  expect(await says($, /resting/)).toBe(true)
})

// What the engine answers about a call the permission check puts to the
// person. The test's engine runs the check inside the call and refuses one
// it would ask about, so the call passes it, and the check the test raises
// after asks.
function dialogs(on: On, judged: 'allow' | 'ask' = 'ask'): () => void {
  let finish = (): void => undefined
  let isCalled = false
  const hang = () =>
    new Promise<{ result: string }>(resolve => {
      isCalled = true
      finish = () => resolve({ result: 'ok' })
    })
  on('tool.call', { tool: 'Bash' }, hang)
  on('tool.call', { tool: 'AskUserQuestion' }, hang)
  // A read needs no one's permission.
  on('tool.check', (_, e) => ({ decision: isCalled && e.tool !== 'Read' ? 'ask' : 'allow' }))
  on('tool.judge', () => ({ decision: judged }))

  return () => finish()
}

test('a dialog for a call of the main loop shows the permission scene until the call returns', async ($, on) => {
  const clock = session(on)
  const finish = dialogs(on)

  await $.turn.start({ text: 'clean up', turnId: 't1' })
  const command = $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'rm -rf build', description: 'Remove the build folder' })
  await clock.advance(1500)
  await $.tool.check({ tool: 'Bash', input: { command: 'rm -rf build' }, tool_use_id: 'c' })
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(true)

  finish()
  await command
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(false)
  expect(await says($, /Remove the build folder/)).toBe(true)
})

test("the classifier's ask puts the call to the person after all", async ($, on) => {
  const clock = session(on)
  const finish = dialogs(on, 'ask')

  await $.turn.start({ text: 'deploy it', turnId: 't1' })
  const command = $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'make deploy' })
  await clock.advance(1500)
  await $.tool.check({ tool: 'Bash', input: { command: 'make deploy' }, tool_use_id: 'c' })
  await $.tool.judge({ tool: 'Bash', input: { command: 'make deploy' }, tool_use_id: 'c' })
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(true)

  finish()
  await command
})

test('a question put to the person shows Claude asking', async ($, on) => {
  const clock = session(on)
  const finish = dialogs(on)

  await $.turn.start({ text: 'pick a colour', turnId: 't1' })
  const question = $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'q', questions: [] })
  await clock.advance(1500)
  await $.tool.check({ tool: 'AskUserQuestion', input: { questions: [] }, tool_use_id: 'q' })
  await clock.advance(1500)
  expect(await says($, /has a question for you/)).toBe(true)

  finish()
  await question
})

test("a call auto mode's classifier lets through opens no dialog", async ($, on) => {
  const clock = session(on)
  const finish = dialogs(on, 'allow')

  await $.turn.start({ text: 'build it', turnId: 't1' })
  const command = $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'make build' })
  await clock.advance(1500)
  await $.tool.check({ tool: 'Bash', input: { command: 'make build' }, tool_use_id: 'c' })
  await $.tool.judge({ tool: 'Bash', input: { command: 'make build' }, tool_use_id: 'c' })
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(false)
  expect(await says($, /make build/)).toBe(true)

  finish()
  await command
})

test("a slow classifier's allow takes the permission scene away", async ($, on) => {
  const clock = session(on)
  const finish = dialogs(on, 'allow')

  await $.turn.start({ text: 'build it', turnId: 't1' })
  const command = $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'make build' })
  await clock.advance(1500)
  await $.tool.check({ tool: 'Bash', input: { command: 'make build' }, tool_use_id: 'c' })
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(true)

  await $.tool.judge({ tool: 'Bash', input: { command: 'make build' }, tool_use_id: 'c' })
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(false)
  expect(await says($, /make build/)).toBe(true)

  finish()
  await command
})

test("a subagent's dialog leaves the crab where it is", async ($, on) => {
  const clock = session(on)
  dialogs(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))

  await $.turn.start({ text: 'look into it', turnId: 't1' })
  await $.tool.call({ tool: 'Read', tool_use_id: 'r', file_path: '/repo/a.ts' })
  await $.tool.check({ tool: 'WebFetch', input: { url: 'https://example.com' }, tool_use_id: 'w' })
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(false)
})

test("a call let through beside another does not keep that one's dialog from showing", async ($, on) => {
  const clock = session(on)
  const finish = dialogs(on)
  on('tool.call', { tool: 'Read' }, () => ({ result: 'ok' }))

  await $.turn.start({ text: 'clean up', turnId: 't1' })
  const command = $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'rm -rf build' })
  await clock.advance(1500)
  await $.tool.check({ tool: 'Bash', input: { command: 'rm -rf build' }, tool_use_id: 'c' })
  // A read in the same response is let through while the dialog is due.
  await $.tool.call({ tool: 'Read', tool_use_id: 'r', file_path: '/repo/a.ts' })
  await clock.advance(1500)
  expect(await says($, /waiting for your permission/)).toBe(true)

  finish()
  await command
})

test("a helper's background command keeps the crab waiting until the helper is resumed and through", async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Agent' }, () => ({ result: 'started' }))
  on('tool.call', { tool: 'Bash' }, () => BACKGROUND)
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'h1' }))
  on('agent.list', () => ({ value: [] }))

  await $.turn.start({ text: 'serve it', turnId: 't1' })
  await spawn($, 'Start the server')
  await $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'npm run dev', run_in_background: true, agentId: 'h1' })
  await $.turn.complete({ answer: 'Started.', durationMs: 1, isAborted: false, turnId: 'h1', reason: 'answer', agentId: 'h1' })
  await $.turn.complete({ answer: 'Started.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(9000)
  expect(await says($, /npm run dev/)).toBe(true)

  // The command's end wakes the helper, not the main loop.
  await spawn($, 'Start the server')
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 'h1', reason: 'answer', agentId: 'h1' })
  await clock.advance(1500)
  expect(await says($, /resting/)).toBe(true)
})

test("a helper's command that ends with the helper's answer keeps no one waiting", async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => ({ result: { ...BACKGROUND.result, backgroundEndsWithFinalResponse: true } }))

  await $.turn.start({ text: 'check it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'npm run dev', run_in_background: true, agentId: 'h1' })
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 'h1', reason: 'answer', agentId: 'h1' })
  await $.turn.complete({ answer: 'Done.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(9000)
  expect(await says($, /resting/)).toBe(true)
})

test('a notification that names only the call that started a task ends it', async ($, on) => {
  const clock = session(on)
  on('tool.call', { tool: 'Bash' }, () => BACKGROUND)

  await $.turn.start({ text: 'build it', turnId: 't1' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'c', command: 'make build', run_in_background: true })
  await $.turn.complete({ answer: 'Started.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  // `taskEnds` names the call `c`; the task's own id here is another.
  await taskEnds($, 'not-b1')
  await clock.advance(9000)
  expect(await says($, /resting/)).toBe(true)
})
