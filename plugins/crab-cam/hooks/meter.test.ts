import { expect, test } from 'claude-code/testing'

import type { ContextFormat, Meter } from '../types'
import { costLines, meterAlt, meterLines, meterRow, meterSvg, meterWidth, money } from './meter'

const RED = '#E5534B'

test('the terminal row fills with what is used', () => {
  expect(meterRow({ context: 0, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null })).toBe('▱▱▱▱▱▱▱▱▱')
  expect(meterRow({ context: 50, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null })).toBe('▰▰▰▰▰▱▱▱▱')
  expect(meterRow({ context: 100, fiveHour: 20, week: 100, tokens: null, window: null, session: null, turn: null })).toBe('▰▰▰▰▰▰▰▰▰ ●○○○○ ●●●●●●●')
})

test('a reading outside 0 to 100 stays on the scale', () => {
  expect(meterRow({ context: 140, fiveHour: -5, week: null, tokens: null, window: null, session: null, turn: null })).toBe('▰▰▰▰▰▰▰▰▰ ○○○○○')
})

test('no pearls where the account has no rate-limit window', () => {
  expect(meterWidth({ context: 10, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null })).toBe(80)
  expect(meterWidth({ context: 10, fiveHour: 5, week: null, tokens: null, window: null, session: null, turn: null })).toBe(132)
  expect(meterSvg({ context: 10, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null }).includes('<circle')).toBe(false)
  expect(meterSvg({ context: 10, fiveHour: 5, week: 5, tokens: null, window: null, session: null, turn: null }).includes('<circle')).toBe(true)
})

test('a gauge turns red only when nearly full', () => {
  expect(meterSvg({ context: 50, fiveHour: 50, week: 50, tokens: null, window: null, session: null, turn: null }).includes(RED)).toBe(false)
  expect(meterSvg({ context: 95, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null }).includes(RED)).toBe(true)
})

test('the meter in words names only what is measured', () => {
  expect(meterAlt({ context: null, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null })).toBe('Context not measured yet')
  expect(meterAlt({ context: 42, fiveHour: 10, week: 3, tokens: null, window: null, session: null, turn: null })).toBe('Context 42% full, 5-hour limit 10% used, weekly limit 3% used')
})

test('the readings in figures leave out what is not measured', () => {
  expect(meterLines({ context: null, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null })).toEqual([])
  expect(meterLines({ context: 62, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null })).toEqual([{ label: 'Context window', value: '62%' }])
  expect(meterLines({ context: 62, fiveHour: 57, week: 41, tokens: null, window: null, session: null, turn: null })).toEqual([
    { label: 'Context window', value: '62%' },
    { label: '5-hour limit', value: '57%' },
    { label: 'Weekly limit', value: '41%' },
  ])
})

test('an amount shows to the cent, and less than a cent as such', () => {
  expect(money(0)).toBe('$0.00')
  expect(money(0.004)).toBe('<$0.01')
  expect(money(0.0099)).toBe('<$0.01')
  expect(money(0.38)).toBe('$0.38')
  expect(money(1234.5)).toBe('$1,234.50')
})

test('the cost in figures waits for a reading, and notes API prices only with rate limits', () => {
  const none = { context: 10, fiveHour: null, week: null, tokens: null, window: null, session: null, turn: null }

  expect(costLines(none)).toEqual([])
  expect(costLines({ ...none, session: 4.12 })).toEqual([{ label: 'Session', value: '$4.12' }])
  expect(costLines({ ...none, session: 4.12, turn: 0.38, fiveHour: 31 })).toEqual([
    { label: 'Session', value: '$4.12' },
    { label: 'This turn', value: '$0.38' },
    { label: 'at API prices', value: '' },
  ])
})

test('the context shows as a percent, in tokens, or both, and falls back to what it has', () => {
  const full: Meter = { context: 42, tokens: 84_300, window: 200_000, fiveHour: null, week: null, session: null, turn: null }
  const value = (meter: Meter, format: ContextFormat) => meterLines(meter, format)[0]?.value

  expect(value(full, 'percent')).toBe('42%')
  expect(value(full, 'tokens')).toBe('84.3k')
  expect(value(full, 'both')).toBe('84.3k / 200k · 42%')
  expect(value({ ...full, window: null }, 'both')).toBe('84.3k · 42%')
  expect(value({ ...full, tokens: null }, 'tokens')).toBe('42%')
  expect(value({ ...full, context: null }, 'both')).toBe('84.3k')
  expect(meterLines({ ...full, context: null, tokens: null }, 'both')).toEqual([])
})
