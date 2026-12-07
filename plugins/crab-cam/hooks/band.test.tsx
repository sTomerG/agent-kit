import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'crab-cam',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isWorking: false, maxRows: 8, bodyColumns: 120, scroll: { offset: 0, bodyRows: 8 }, view: {} },
} as const

test('the band draws on the terminal, the desktop and VS Code', async $ => {
  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })

    expect(await ui.find({ type: 'Text', text: /Claude is resting/ })).toBeDefined()
    await ui.unmount()
  }
})

test('details spell the readings out beside the meter on every surface', async ($, on) => {
  on('session.measure', () => ({ changed: [] }))
  await $.command.run({
    command: 'crab-cam',
    args: 'details',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })
  await $.session.measure({
    changed: [],
    context: { tokens: 62000, window: 100000, percent: 62 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 57, resetsAt: '2026-10-04T12:00:00Z' },
      { kind: 'seven_day', percentUsed: 41, resetsAt: '2026-10-04T12:00:00Z' },
    ],
  })

  for (const surface of ['terminal', 'desktop', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })

    expect(await ui.find({ type: 'Text', text: /Context window/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /57%/ })).toBeDefined()
    await ui.unmount()
  }
})

test('the crab keeps its shape, with black behind the eyes on the terminal', async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

  expect(await ui.find({ type: 'Text', text: '▝▜█████▛▘' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '▛███▜', props: { backgroundColor: 'black' } })).toBeDefined()
  await ui.unmount()
})

test('the demo animates the terminal between turns, and stops at rest after', async ($, on) => {
  on('session.surfaces', () => ({ value: ['terminal'] }))
  const clock = mock.clock(on)
  const shows = async (text: string) => {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const found = await ui.find({ type: 'Text', text })
    await ui.unmount()

    return found !== undefined
  }

  await $.command.run({
    command: 'crab-cam',
    args: 'demo',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })
  expect(await shows('°│ ·   │')).toBe(true)
  await clock.advance(600)
  expect(await shows('°│ ··  │')).toBe(true)

  // Past the last of the demo's scenes, three seconds each.
  await clock.advance(120_000)
  const resting = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await resting.find({ type: 'Text', text: /Claude is resting/ })).toBeDefined()
  await resting.unmount()
  const before = [await shows(' z  '), await shows('  z '), await shows('   Z')]
  await clock.advance(600)
  expect([await shows(' z  '), await shows('  z '), await shows('   Z')]).toEqual(before)
})

test('cost shows what the session and the turn cost, the turn growing with each response', async ($, on) => {
  let usd = 1
  const figures = () => ({
    startedAt: 0,
    context: { tokens: 62000, window: 100000, percent: 62 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 57, resetsAt: '2026-10-04T12:00:00Z' }],
    cost: { usd },
  })
  on('session.usage', () => ({ value: figures() }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.measure', () => ({ changed: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_, e) {
    usd += 0.38

    return { turnId: e.turnId, index: e.index, answer: 'Hi.', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  const shows = async (text: RegExp) => {
    // The mod reads the figures without waiting on them.
    for (let turn = 0; turn < 20; turn++) {
      await Promise.resolve()
    }
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const found = await ui.find({ type: 'Text', text })
    await ui.unmount()

    return found !== undefined
  }

  await $.command.run({
    command: 'crab-cam',
    args: 'cost',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })
  await $.turn.start({ text: 'hello', turnId: 't1' })
  expect(await shows(/^\$1\.00$/)).toBe(true)
  expect(await shows(/^\$0\.00$/)).toBe(true)

  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1 })) {
    // No chunks: the response only costs.
  }
  expect(await shows(/^\$1\.38$/)).toBe(true)
  expect(await shows(/^\$0\.38$/)).toBe(true)
  expect(await shows(/This turn/)).toBe(true)
  expect(await shows(/at API prices/)).toBe(true)

  await $.turn.complete({ answer: 'Hi.', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await $.session.measure({ changed: ['cost'], ...figures() })
  expect(await shows(/^\$0\.38$/)).toBe(true)
})

test('no cost shows before the first reading, nor the API note off a subscription', async ($, on) => {
  on('session.measure', () => ({ changed: [] }))
  await $.command.run({
    command: 'crab-cam',
    args: 'cost',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })
  await $.session.measure({ changed: [], context: { tokens: 1000, window: 100000, percent: 1 }, rateLimits: [] })
  const before = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await before.find({ type: 'Text', text: /Session/ })).toBeUndefined()
  await before.unmount()

  await $.session.measure({ changed: ['cost'], context: { tokens: 1000, window: 100000, percent: 1 }, rateLimits: [], cost: { usd: 0.004 } })
  const after = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: /Session/ })).toBeDefined()
  expect(await after.find({ type: 'Text', text: '<$0.01' })).toBeDefined()
  expect(await after.find({ type: 'Text', text: /at API prices/ })).toBeUndefined()
  await after.unmount()
})

test('on the desktop the label and a long detail stay on one row each, so the band keeps its height', async ($, on) => {
  on('tool.call', { tool: 'Bash' }, () => ({ result: 'ok' }))
  await $.tool.call({ tool: 'Bash', tool_use_id: 'a', command: 'ls', description: 'x'.repeat(200) })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /^x+…$/ }))?.props.wrap).toBe('truncate-end')
  expect((await ui.find({ type: 'Text', text: /Claude is/ }))?.props.wrap).toBe('truncate-end')
  await ui.unmount()
})
