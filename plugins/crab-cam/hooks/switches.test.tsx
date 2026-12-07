import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = {
  plugin: 'crab-cam',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 8, bodyColumns: 120, scroll: { offset: 0, bodyRows: 8 }, view: {} },
  surface: 'desktop',
} as const
const START = { cwd: '/work', surface: 'desktop', isInteractive: true } as const

// What the engine answers beneath the mod, with the plugin's store in memory,
// so a test can seed the store and read what the mod kept.
function store(on: On, entries: Record<string, unknown> = {}): Record<string, unknown> {
  on('store.get', (_, e) => ({ value: entries[e.key] }))
  on('store.set', (_, e) => {
    entries[e.key] = e.value

    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.measure', () => ({ changed: [] }))

  return entries
}

async function crabCam($: Engine, args: string): Promise<void> {
  await $.command.run({
    command: 'crab-cam',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })
}

async function measure($: Engine): Promise<void> {
  await $.session.measure({
    changed: [],
    context: { tokens: 62000, window: 100000, percent: 62 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 57, resetsAt: '2026-10-04T12:00:00Z' },
      { kind: 'seven_day', percentUsed: 41, resetsAt: '2026-10-04T12:00:00Z' },
    ],
  })
}

// Whether the band says this now.
async function says($: Engine, text: RegExp): Promise<boolean> {
  const ui = await $.ui.mount(BAND)
  const found = await ui.find({ type: 'Text', text })
  await ui.unmount()

  return found !== undefined
}

test('each switch /crab-cam sets is kept for the next session', async ($, on) => {
  const kept = store(on)

  await crabCam($, 'details')
  await crabCam($, 'cost')
  await crabCam($, 'context tokens')
  await crabCam($, 'commands')
  await crabCam($, 'meter')
  await crabCam($, '')
  expect(kept).toEqual({ isDetailed: true, isCosted: true, contextFormat: 'tokens', isRaw: true, isHidden: true, isMetered: false })

  await crabCam($, 'details')
  expect(kept.isDetailed).toBe(false)
})

// Whether the band draws the shell, which only the drawing names in words.
async function drawsShell($: Engine): Promise<boolean> {
  const ui = await $.ui.mount(BAND)
  const drawings = await ui.findAll({ type: 'Svg' })
  await ui.unmount()

  return drawings.some(drawing => String(drawing.props.alt).startsWith('Context'))
}

test('the shell, the readings and the cost each have a switch of their own', async ($, on) => {
  store(on)
  await measure($)
  await $.session.measure({
    changed: ['cost'],
    context: { tokens: 62000, window: 100000, percent: 62 },
    rateLimits: [],
    cost: { usd: 2.5 },
  })

  await crabCam($, 'meter')
  await crabCam($, 'details')
  expect(await drawsShell($)).toBe(false)
  expect(await says($, /Context window/)).toBe(true)
  expect(await says($, /Session/)).toBe(false)

  await crabCam($, 'details')
  await crabCam($, 'cost')
  expect(await says($, /Context window/)).toBe(false)
  expect(await says($, /^\$2\.50$/)).toBe(true)

  await crabCam($, 'cost')
  expect(await says($, /Session/)).toBe(false)
  await crabCam($, 'meter')
  expect(await drawsShell($)).toBe(true)
})

test('the readings show the context in the format chosen', async ($, on) => {
  const kept = store(on)
  await crabCam($, 'details')
  await measure($)
  expect(await says($, /^62%$/)).toBe(true)

  await crabCam($, 'context tokens')
  expect(await says($, /^62k$/)).toBe(true)
  await crabCam($, 'context both')
  expect(await says($, /^62k \/ 100k · 62%$/)).toBe(true)
  expect(kept.contextFormat).toBe('both')

  // A word it does not know changes nothing, and hides no crab.
  await crabCam($, 'context huge')
  expect(await says($, /^62k \/ 100k · 62%$/)).toBe(true)
  expect(await says($, /Claude is resting/)).toBe(true)
})

test('a person who kept the details on keeps seeing the cost', async ($, on) => {
  store(on, { isDetailed: true })
  await $.session.start(START)
  await $.session.measure({ changed: ['cost'], context: { tokens: 1000, window: 100000, percent: 1 }, rateLimits: [], cost: { usd: 1 } })
  expect(await says($, /Session/)).toBe(true)
})

test('the cost a person turned off stays off, with the details on', async ($, on) => {
  store(on, { isDetailed: true, isCosted: false, contextFormat: 'huge' })
  await $.session.start(START)
  await $.session.measure({ changed: ['cost'], context: { tokens: 1000, window: 100000, percent: 1 }, rateLimits: [], cost: { usd: 1 } })
  expect(await says($, /Session/)).toBe(false)
  expect(await says($, /^1%$/)).toBe(true)
})

test('a new session starts with the switches an earlier session kept', async ($, on) => {
  store(on, { isDetailed: true })

  await $.session.start(START)
  await measure($)
  expect(await says($, /Context window/)).toBe(true)
})

test('a new session with nothing kept starts without the readings', async ($, on) => {
  store(on)

  await $.session.start(START)
  await measure($)
  expect(await says($, /Context window/)).toBe(false)
})

test('a reload keeps what this session set, whatever another session kept since', async ($, on) => {
  const kept = store(on)

  await crabCam($, 'details')
  kept.isDetailed = false
  await $.session.start(START)
  await measure($)
  expect(await says($, /Context window/)).toBe(true)
})

test('a kept value that is not true or false is passed by', async ($, on) => {
  store(on, { isHidden: 'yes', isDetailed: 1 })

  await $.session.start(START)
  await measure($)
  expect(await says($, /Claude is resting/)).toBe(true)
  expect(await says($, /Context window/)).toBe(false)
})
