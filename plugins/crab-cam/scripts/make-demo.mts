// Writes the README's animations with the mod's own drawings, as the desktop
// app draws them: assets/demo-scenes.svg loops through a few scenes,
// assets/demo-meter.svg fills the meter, assets/demo-meter-details.svg does
// the same with the readings and the cost beside it (`/crab-cam details`,
// `/crab-cam cost`), and
// assets/demo-pane.svg shows the Crab crew pane at work on the demo's sample
// crew. Run: npx tsx scripts/make-demo.mts
import { mkdirSync, writeFileSync } from 'node:fs'

import { SAMPLE_TURN_MS, colourOf, elapsedOf, groupsOf, pillsOf, sampleCrew, sceneOfMember, sceneOf, titleOf } from '../hooks/crew'
import { costLines, meterLines, meterSvg, meterWidth } from '../hooks/meter'
import { CRAB_WIDTH, PROP_WIDTH, SCENE_HEIGHT, crabSvg, propSvg } from '../hooks/scenes'

const OUT = new URL('../assets', import.meta.url).pathname

const SCENES = [
  ['thinking', 'Claude is thinking', ''],
  ['reading', 'Claude is reading', 'register.tsx'],
  ['searching', 'Claude is searching', 'activityOf'],
  ['coding', 'Claude is writing code', 'activity.ts'],
  ['testing', 'Claude is running tests', 'claude plugin test plugins/crab-cam'],
  ['git', 'Claude is working with git', 'git commit -m "Recognise shell commands"'],
  ['done', 'Done!', ''],
] as const

// Context, five-hour and weekly use in percents, step by step up to nearly full.
const READINGS = [
  [4, 6, 12],
  [18, 14, 16],
  [33, 26, 22],
  [48, 41, 30],
  [62, 57, 41],
  [77, 72, 55],
  [89, 90, 70],
  [98, 97, 88],
] as const

// The session's cost and the turn's in US dollars, step by step as the
// readings above fill.
const COSTS = [
  [0.12, 0.12],
  [0.58, 0.21],
  [1.24, 0.33],
  [2.05, 0.41],
  [2.87, 0.29],
  [3.74, 0.52],
  [4.12, 0.38],
  [5.03, 0.47],
] as const

const HEIGHT = 128
const SCALE = 1.5
const PAD = 24
const TOP = (HEIGHT - SCENE_HEIGHT * SCALE) / 2
const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'
const TEXT = '#F5F4EF'
const DIM = '#A8A69D'

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const short = (value: number) => String(Math.round(value * 10000) / 10000)

// A drawing of the mod, placed in the band at a size: its own <svg>, nested.
const place = (svg: string, x: number, width: number) =>
  svg
    .replace(/^<svg /, `<svg x="${x}" y="${TOP}" `)
    .replace(/ width="[\d.]+" height="[\d.]+"/, ` width="${width}" height="${SCENE_HEIGHT * SCALE}"`)

// One step of a loop: shown for its own stretch and hidden for the rest.
function step(index: number, steps: number, seconds: number, inside: string): string {
  const from = index / steps
  const to = (index + 1) / steps
  const [values, keyTimes] =
    index === 0 ? ['1;0', `0;${short(to)}`] : to === 1 ? ['0;1', `0;${short(from)}`] : ['0;1;0', `0;${short(from)};${short(to)}`]

  return (
    `<g opacity="${index === 0 ? 1 : 0}">` +
    `<animate attributeName="opacity" calcMode="discrete" values="${values}" keyTimes="${keyTimes}" dur="${steps * seconds}s" repeatCount="indefinite"/>` +
    inside +
    `</g>`
  )
}

// The band the drawings stand in: a dark panel, so it reads on any page.
const band = (width: number, label: string, inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${HEIGHT}" width="${width}" height="${HEIGHT}" ` +
  `font-family="${SANS}" role="img" aria-label="${escape(label)}">` +
  `<rect width="${width}" height="${HEIGHT}" rx="14" fill="#262624"/>` +
  `<rect x="0.5" y="0.5" width="${width - 1}" height="${HEIGHT - 1}" rx="13.5" fill="none" stroke="#3D3D3A"/>` +
  inside +
  `</svg>\n`

function scenesDemo(): string {
  const textX = PAD + (CRAB_WIDTH + PROP_WIDTH) * SCALE + 24
  const steps = SCENES.map(([activity, label, detail], index) =>
    step(
      index,
      SCENES.length,
      2.5,
      place(crabSvg(activity), PAD, CRAB_WIDTH * SCALE) +
        place(propSvg(activity), PAD + CRAB_WIDTH * SCALE, PROP_WIDTH * SCALE) +
        `<text x="${textX}" y="${detail === '' ? 71 : 60}" font-size="20" font-weight="600" fill="${TEXT}">${escape(label)}</text>` +
        (detail === '' ? '' : `<text x="${textX}" y="86" font-size="13" fill="${DIM}" font-family="${MONO}">${escape(detail)}</text>`),
    ),
  )

  return band(600, 'crab-cam: a crab above the prompt acts out what Claude is doing', steps.join(''))
}

// The meter filling up: the shell alone, as it stands by default, or with its
// readings and the cost spelled out beside it (`/crab-cam details`, `/crab-cam cost`).
function meterDemo(detailed: boolean): string {
  const steps = READINGS.map(([context, fiveHour, week], index) => {
    const [session, turn] = COSTS[index]
    const meter = { context, tokens: null, window: null, fiveHour, week, session, turn }
    const textX = PAD + meterWidth(meter) * SCALE + 28
    const table = (x: number, width: number, rows: readonly { label: string; value: string }[]) =>
      rows
        .map(
          (line, row) =>
            `<text x="${x}" y="${44 + row * 26}" font-size="15" fill="${DIM}">${line.label}</text>` +
            `<text x="${x + width}" y="${44 + row * 26}" font-size="15" font-weight="600" fill="${TEXT}" text-anchor="end">${line.value}</text>`,
        )
        .join('')
    const lines = table(textX, 170, meterLines(meter)) + table(textX + 200, 140, costLines(meter))

    return step(index, READINGS.length, 1.5, place(meterSvg(meter), PAD, meterWidth(meter) * SCALE) + (detailed ? lines : ''))
  })

  return detailed
    ? band(644, 'crab-cam meter with details: the readings in figures beside the shell and the pearls, and the cost beside them', steps.join(''))
    : band(246, 'crab-cam meter: the shell fills with the context window, the pearls with the rate limits', steps.join(''))
}

// The pane's cards, each with its drawing a little larger than the band's,
// and the calm colours a dark theme gives them: a fill a shade lighter than the
// pane, a faint edge, and pills a shade lighter again.
const CARD_SCALE = 1.1
const CARD_HEIGHT = 128
const HEADING = 34
const PANE_WIDTH = 600
const CARD_FILL = '#30302E'
const CARD_EDGE = '#4A4945'
const PILL_FILL = '#3D3D3A'
const DONE = '#4EBA65'
const FAILED = '#E5534B'

// A subject cut to what fits beside its statement on a card.
const clipped = (text: string, room: number) => (text.length > room ? `${text.slice(0, room - 1)}…` : text)

// About how wide a line of text is drawn, for the pills around it.
const textWidth = (text: string, size: number) => text.length * size * 0.56

// The Crab crew pane as the demo fills it: the sample crew turn by turn, one
// helper moving on at a time, its subagents and its workflow's agents each
// under their heading.
function paneDemo(): string {
  const steps = 16
  let height = 0
  const frames = Array.from({ length: steps }, (_, index) => {
    const crew = sampleCrew(0, index * SAMPLE_TURN_MS + 4000)
    let y = PAD
    let inside = ''

    for (const group of groupsOf(crew)) {
      inside +=
        `<text x="${PAD}" y="${y + 20}" font-size="14" font-weight="600" fill="${TEXT}">⌄ ${escape(group.heading)}</text>` +
        `<text x="${PANE_WIDTH - PAD}" y="${y + 20}" font-size="13" fill="${DIM}" text-anchor="end">${group.running} of ${group.members.length} running</text>`
      y += HEADING

      for (const member of group.members) {
        const colour = colourOf(member)
        const activity = sceneOf(member)
        const textX = PAD + 14 + (CRAB_WIDTH + PROP_WIDTH) * CARD_SCALE + 14
        const drawingY = y + (CARD_HEIGHT - SCENE_HEIGHT * CARD_SCALE) / 2
        const drawing = (svg: string, x: number, width: number) =>
          svg
            .replace(/^<svg /, `<svg x="${x}" y="${drawingY}" `)
            .replace(/ width="[\d.]+" height="[\d.]+"/, ` width="${width}" height="${SCENE_HEIGHT * CARD_SCALE}"`)
        const scene = sceneOfMember(member)
        const time =
          member.phase === 'done'
            ? { glyph: '✓', colour: DONE }
            : member.phase === 'failed'
              ? { glyph: '✕', colour: FAILED }
              : { glyph: '', colour: DIM }
        let pillX = textX
        let pills = ''

        for (const part of pillsOf(member)) {
          const width = textWidth(part, 11) + 14
          pills +=
            `<rect x="${pillX}" y="${y + 66}" width="${width}" height="18" rx="5" fill="${PILL_FILL}"/>` +
            `<text x="${pillX + 7}" y="${y + 79}" font-size="11" fill="${DIM}">${escape(part)}</text>`
          pillX += width + 6
        }

        inside +=
          `<rect x="${PAD}" y="${y}" width="${PANE_WIDTH - PAD * 2}" height="${CARD_HEIGHT}" rx="10" fill="${CARD_FILL}" ` +
          `stroke="${CARD_EDGE}" stroke-width="1"/>` +
          drawing(crabSvg(activity, colour, 10), PAD + 14, CRAB_WIDTH * CARD_SCALE) +
          drawing(propSvg(activity), PAD + 14 + CRAB_WIDTH * CARD_SCALE, PROP_WIDTH * CARD_SCALE) +
          `<text x="${textX}" y="${y + 28}" font-size="14" font-weight="600" fill="${TEXT}">${escape(titleOf(member, crew.members))}</text>` +
          `<text x="${PANE_WIDTH - PAD - 14}" y="${y + 28}" font-size="12" fill="${time.colour}" text-anchor="end">${time.glyph === '' ? '' : `${time.glyph} `}${elapsedOf(member, crew.now)}</text>` +
          `<text x="${textX}" y="${y + 52}" font-size="12" fill="${TEXT}">${escape(scene.verb)}` +
          (scene.subject === '' ? '' : ` <tspan fill="${DIM}">· ${escape(clipped(scene.subject, 44 - scene.verb.length))}</tspan>`) +
          `</text>` +
          pills +
          `<text x="${textX}" y="${y + 108}" font-size="11" fill="${DIM}">› Steps (${member.steps.length})</text>`
        y += CARD_HEIGHT + 10
      }

      y += 8
    }

    height = Math.max(height, y + PAD - 18)

    return step(index, steps, 2, inside)
  })

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PANE_WIDTH} ${height}" width="${PANE_WIDTH}" height="${height}" ` +
    `font-family="${SANS}" role="img" aria-label="The Crab crew pane: a card for each subagent, with its own crab acting out its work">` +
    `<rect width="${PANE_WIDTH}" height="${height}" rx="14" fill="#262624"/>` +
    `<rect x="0.5" y="0.5" width="${PANE_WIDTH - 1}" height="${height - 1}" rx="13.5" fill="none" stroke="#3D3D3A"/>` +
    frames.join('') +
    `</svg>\n`
  )
}

mkdirSync(OUT, { recursive: true })
writeFileSync(`${OUT}/demo-scenes.svg`, scenesDemo())
writeFileSync(`${OUT}/demo-meter.svg`, meterDemo(false))
writeFileSync(`${OUT}/demo-meter-details.svg`, meterDemo(true))
writeFileSync(`${OUT}/demo-pane.svg`, paneDemo())
