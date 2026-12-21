import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/db'
import { dayKey, half, hhmm, zoned } from '../src/lib/dates'
import { esc, meetingIcs } from '../src/lib/ics'
import {
  PIPELINE,
  dealValue,
  eur,
  loomDue,
  loomDueAt,
  loomLink,
  markLoomSent,
  moveStage,
  nextStep,
  parseValue,
  pipeStage,
  proposalLater,
  summarizePipeline,
} from '../src/lib/pipeline'
import { applyOutcome, nextCallNo, sessionOrder } from '../src/lib/queue'
import { openerFor } from '../src/lib/scripts'
import { LOOM_CALLS, STAGE_LABEL, type Contact, type Settings } from '../src/types'

const S: Settings = { ...DEFAULT_SETTINGS }
let n = 0
const contact = (over: Partial<Contact> = {}): Contact => ({
  id: `p${n++}`,
  updatedAt: '',
  createdAt: '',
  phone: '+34600555100',
  company: 'Clínica Prueba',
  extras: {},
  listIds: ['L1'],
  rank: n,
  stage: 'new',
  attempts: 0,
  step: 0,
  ...over,
})
const at = (iso?: string) => (iso ? `${dayKey(iso)} ${hhmm(new Date(iso))}` : undefined)

describe('the Loom after the test', () => {
  // The test message went out on Tuesday 12 January 2027 in the evening.
  const tested = contact({ stage: 'test', attempts: 2, step: 2, testSentAt: zoned(2027, 1, 12, 21, 30).toISOString() })

  it('is due two days after the test message, to see whether and when they reply', () => {
    expect(loomDueAt(tested)!.toISOString()).toBe(zoned(2027, 1, 14).toISOString())
    expect(loomDue(tested, zoned(2027, 1, 13, 23, 59))).toBe(false)
    expect(loomDue(tested, zoned(2027, 1, 14, 9))).toBe(true)
    expect(loomDue({ ...tested, testSentAt: undefined }, zoned(2027, 1, 20))).toBe(false)
    expect(loomDue({ ...tested, loomAt: zoned(2027, 1, 14).toISOString() }, zoned(2027, 1, 20))).toBe(false)
  })

  it('keeps the reply and the link, and plans the first call for the next calling day', () => {
    const c = markLoomSent(tested, S, zoned(2027, 1, 14, 11), { url: 'https://www.loom.com/share/abc', reply: 'Replied Wednesday 9:40 with the price' })
    expect(c.stage).toBe('loom')
    expect(c.loomAt).toBe(zoned(2027, 1, 14, 11).toISOString())
    expect([c.loomCalls, c.loomUrl, c.testReply]).toEqual([0, 'https://www.loom.com/share/abc', 'Replied Wednesday 9:40 with the price'])
    expect(at(c.followUpAt)).toBe('2027-01-15 10:00')
    expect(c.notes).toBe('14 Jan: Loom sent')
    expect(openerFor(c, true)).toBe('afterLoom')
    expect(pipeStage(c)).toBe('loom')
  })

  it(`gives ${LOOM_CALLS} calls, morning and afternoon in turn, then a pause and a new round`, () => {
    let c = markLoomSent(tested, S, zoned(2027, 1, 14, 11))
    const log: string[] = []
    const outcomes = ['no_answer', 'gatekeeper', 'busy'] as const
    for (const o of outcomes) {
      const now = new Date(c.followUpAt!)
      log.push(`${dayKey(now)} ${half(now)}`)
      c = applyOutcome(c, o, S, { now: new Date(now.getTime() + 5 * 60_000) })
    }
    // Friday, then two calling days later in the afternoon (Monday is a rest day), then two more in the morning.
    expect(log).toEqual(['2027-01-15 am', '2027-01-20 pm', '2027-01-22 am'])
    expect(c.stage).toBe('paused')
    expect(c.loomCalls).toBe(3)
    expect(c.followUpAt).toBeUndefined()
    expect(at(c.retryAt)).toBe('2027-04-22 10:00')
    // Back from the pause it is a new round with the first opener; what the Loom got is kept.
    expect(nextCallNo(c)).toBe(1)
    expect(openerFor(c, false)).toBe('first')
    expect(c.loomAt).toBe(zoned(2027, 1, 14, 11).toISOString())
    expect(pipeStage(c)).toBeNull()
  })

  it('a call-back keeps the clinic after the Loom; a meeting moves it on', () => {
    const loom = markLoomSent(tested, S, zoned(2027, 1, 14, 11))
    const promised = zoned(2027, 1, 15, 17).toISOString()
    const cb = applyOutcome(loom, 'callback', S, { now: zoned(2027, 1, 15, 10, 5), followUpAt: promised })
    expect([cb.stage, cb.followUpAt, cb.loomCalls]).toEqual(['loom', promised, 0])
    const meet = applyOutcome(loom, 'demo', S, { now: zoned(2027, 1, 15, 10, 5), followUpAt: zoned(2027, 1, 19, 16).toISOString() })
    expect(meet.stage).toBe('demo')
    expect(openerFor(meet, true)).toBe('promised')
  })

  it('a new test after an earlier one keeps the earlier reply and link in the notes', () => {
    const old = { ...markLoomSent(tested, S, zoned(2027, 1, 14, 11), { url: 'https://loom.com/share/x', reply: 'No reply' }), stage: 'paused' as const }
    const c = applyOutcome(old, 'test', S, { now: zoned(2027, 5, 4, 10), consent: { who: 'Dra. Prueba', channel: 'WhatsApp', to: '+34600555101' } })
    expect(c.stage).toBe('test')
    expect([c.testSentAt, c.loomAt, c.loomUrl, c.testReply, c.loomCalls]).toEqual([undefined, undefined, undefined, undefined, undefined])
    expect(c.notes?.split('\n')[0]).toBe('4 May: Earlier test: test sent 12 Jan; their reply: No reply; Loom sent 14 Jan; https://loom.com/share/x')
  })

  it('takes only http and https links', () => {
    expect(loomLink('www.loom.com/share/abc')).toBe('https://www.loom.com/share/abc')
    expect(loomLink('  ')).toBeUndefined()
    expect(loomLink('javascript:alert(1)')).toBeNull()
    expect(loomLink('ftp://example.test/x')).toBeNull()
  })
})

describe('the post-Loom calls in the session', () => {
  it('come with the promised calls when due, and after the tries when meant for later', () => {
    const now = zoned(2027, 1, 15, 10)
    const loomNow = contact({ stage: 'loom', followUpAt: zoned(2027, 1, 15, 10).toISOString() })
    const loomLater = contact({ stage: 'loom', followUpAt: zoned(2027, 1, 15, 16, 30).toISOString() })
    const tryNow = contact({ stage: 'attempted', step: 1, retryAt: zoned(2027, 1, 15, 10).toISOString() })
    const fresh = contact()
    const order = sessionOrder(
      [
        { contact: loomLater, kind: 'loom' },
        { contact: fresh, kind: 'new' },
        { contact: tryNow, kind: 'retry' },
        { contact: loomNow, kind: 'loom' },
      ],
      now,
    )
    expect(order.map((o) => o.contact.id)).toEqual([loomNow.id, tryNow.id, fresh.id, loomLater.id])
  })
})

describe('the pipeline', () => {
  it('has the stages in order, and the old stage names still read', () => {
    expect(PIPELINE.map((p) => p.label)).toEqual(['Interested', 'Test', 'Loom', 'Meeting', 'Proposal', 'Client'])
    expect([STAGE_LABEL.demo, STAGE_LABEL.won, STAGE_LABEL.loom, STAGE_LABEL.proposal]).toEqual(['Meeting', 'Client', 'Loom', 'Proposal'])
    expect(pipeStage(contact({ stage: 'talked' }))).toBe('interested')
    expect(pipeStage(contact({ stage: 'attempted' }))).toBeNull()
    expect(pipeStage(contact({ stage: 'demo', deleted: 1 }))).toBeNull()
  })

  it('counts deals and € a month per stage, with each clinic’s own value', () => {
    const all = [
      contact({ stage: 'talked', followUpAt: zoned(2027, 1, 15, 10).toISOString() }),
      contact({ stage: 'interested', value: 1500, followUpAt: zoned(2027, 1, 14, 10).toISOString() }),
      contact({ stage: 'test' }),
      contact({ stage: 'loom' }),
      contact({ stage: 'demo', value: 3000 }),
      contact({ stage: 'proposal' }),
      contact({ stage: 'won', value: 2000 }),
      contact({ stage: 'won' }),
      contact({ stage: 'new' }),
      contact({ stage: 'attempted' }),
      contact({ stage: 'paused' }),
      contact({ stage: 'lost' }),
      contact({ stage: 'dnc' }),
      contact({ stage: 'invalid' }),
      contact({ stage: 'invalid', deleted: 1 }),
    ]
    const p = summarizePipeline(all, S)
    expect(Object.fromEntries(PIPELINE.map((x) => [x.stage, [p.stages[x.stage].contacts.length, p.stages[x.stage].value]]))).toEqual({
      interested: [2, 1500 + 2497],
      test: [1, 2497],
      loom: [1, 2497],
      demo: [1, 3000],
      proposal: [1, 2497],
      won: [2, 4497],
    })
    expect(p.open).toEqual({ count: 6, value: 1500 + 2497 * 4 + 3000 })
    expect([p.cold, p.lost, p.dnc, p.invalid]).toEqual([3, 1, 1, 1])
    // The one to call first comes first.
    expect(p.stages.interested.contacts[0].value).toBe(1500)
    expect(dealValue(contact(), { dealValue: 3100 })).toBe(3100)
    expect(eur(12482)).toBe('12,482 €')
  })

  it('reads the value as typed, in Spanish or English style', () => {
    expect(['2497', '2.497', '2,497', '2 497 €', '', 'abc', '-5'].map(parseValue)).toEqual([2497, 2497, 2497, 2497, undefined, null, null])
  })

  it('moves a clinic on and plans the next step', () => {
    const now = zoned(2027, 1, 15, 12) // Friday
    const meeting = contact({ stage: 'demo', followUpAt: zoned(2027, 1, 15, 10).toISOString() })
    const prop = moveStage(meeting, 'proposal', S, now)
    expect([prop.stage, at(prop.followUpAt)]).toEqual(['proposal', '2027-01-20 10:00'])
    expect(at(proposalLater(prop, S, zoned(2027, 1, 20, 11)).followUpAt)).toBe('2027-01-22 10:00')
    const won = moveStage(prop, 'won', S, now)
    expect([won.stage, won.wonAt, won.followUpAt, won.retryAt]).toEqual(['won', now.toISOString(), undefined, undefined])
    expect(won.notes).toBe('15 Jan: Became a client\n15 Jan: Stage: Proposal')
    const lost = moveStage(prop, 'lost', S, now)
    expect([lost.stage, lost.followUpAt]).toEqual(['lost', undefined])
    const promised = zoned(2027, 1, 19, 17).toISOString()
    expect(moveStage(contact({ stage: 'talked', followUpAt: promised }), 'interested', S, now).followUpAt).toBe(promised)
    expect(at(moveStage(contact({ stage: 'attempted', retryAt: promised }), 'interested', S, now).followUpAt)).toBe('2027-01-19 10:00')
  })

  it('says the next step in a few words', () => {
    const now = zoned(2027, 1, 15, 12)
    expect(nextStep(contact({ stage: 'test' }), now)).toBe('Send the test message')
    expect(nextStep(contact({ stage: 'test', testSentAt: zoned(2027, 1, 14, 21).toISOString() }), now)).toBe('Loom from Sat 16 Jan')
    expect(nextStep(contact({ stage: 'test', testSentAt: zoned(2027, 1, 12, 21).toISOString() }), now)).toBe('Make the Loom')
    expect(nextStep(contact({ stage: 'loom', loomCalls: 1, followUpAt: zoned(2027, 1, 20, 16, 30).toISOString() }), now)).toBe('Call 2 of 3 · Wed 20 Jan 16:30')
    expect(nextStep(contact({ stage: 'demo', followUpAt: zoned(2027, 1, 15, 16).toISOString() }), now)).toBe('Meeting Today 16:00')
    expect(nextStep(contact({ stage: 'new' }), now)).toBe('')
  })
})

describe('the meeting in the calendar', () => {
  it("is in Spain's time, with the clinic's details", () => {
    const c = contact({
      stage: 'demo',
      company: 'Clínica Prueba, Sol; Centro',
      person: 'Dra. Prueba',
      followUpAt: zoned(2027, 1, 19, 16).toISOString(),
      loomUrl: 'https://www.loom.com/share/abc',
    })
    const f = meetingIcs(c)!
    expect(f.filename).toBe('meeting-Clinica-Prueba-Sol-Centro-2027-01-19.ics')
    expect(f.content).toContain('BEGIN:VTIMEZONE')
    expect(f.content).toContain('DTSTART;TZID=Europe/Madrid:20270119T160000')
    expect(f.content).toContain('DTEND;TZID=Europe/Madrid:20270119T163000')
    expect(f.content).toContain('SUMMARY:Meeting: Clínica Prueba\\, Sol\\; Centro')
    expect(f.content).toContain('LOCATION:+34 600 55 51 00')
    expect(f.content).toContain('DESCRIPTION:Dra. Prueba\\n+34 600 55 51 00\\nLoom: https://www.loom.com/share/abc')
    expect(f.content).toContain('TRIGGER:-PT15M')
    expect(f.content.split('\r\n').every((l) => !l.includes('\n'))).toBe(true)
  })

  it('keeps the wall-clock time in summer too', () => {
    const f = meetingIcs(contact({ stage: 'demo', followUpAt: zoned(2027, 7, 1, 10).toISOString() }))!
    expect(f.content).toContain('DTSTART;TZID=Europe/Madrid:20270701T100000')
  })

  it('needs a meeting with a time', () => {
    expect(meetingIcs(contact({ stage: 'demo' }))).toBeNull()
    expect(meetingIcs(contact({ stage: 'talked', followUpAt: zoned(2027, 1, 19, 16).toISOString() }))).toBeNull()
  })

  it('escapes text as the calendar format wants', () => {
    expect(esc('a\\b;c,d\r\ne')).toBe('a\\\\b\\;c\\,d\\ne')
  })
})
