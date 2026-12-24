import type { Contact, ListKind, ScriptKey, Settings } from '../types'
import { parts, weekday } from './dates'
import { calOf, nextCallDay } from './calendar'
import { inRound, nextCallNo } from './queue'

/** What each script is for, in the order Settings shows them. */
export const SCRIPT_NAME: Record<ScriptKey, string> = {
  first: 'First call, at reception',
  boss: 'To the decision maker',
  again: 'Next call of the round',
  promised: 'Promised call-back',
  afterLoom: 'After the Loom',
  email: 'If they say "mándeme un correo"',
  test: 'Test message, on WhatsApp',
}

/**
 * The call scripts, in Spanish. Placeholders: {me}, {company}, {person}, {last} (day of the last call),
 * {day1} and {day2} (the next two calling days), {loom} (day the Loom went out).
 * Every opener says who is calling, that it is a sales call, and that they can ask not to be called again.
 */
export const DEFAULT_SCRIPTS: Record<ScriptKey, string> = {
  first:
    'Hola, soy {me}, de {company}. Es una llamada comercial; si prefieren que no les llame más, dígamelo. ¿Quién se encarga de los presupuestos que los pacientes no aceptan? ¿Cuándo le puedo encontrar?',
  boss: 'Cuando un paciente se lleva un presupuesto de implantes y no contesta, ¿quién le vuelve a llamar? … Nosotros automatizamos ese seguimiento. ¿Se lo enseño en 15 minutos, el {day1} a las 10 o el {day2} a las 16?',
  again:
    'Hola, soy {me}, de {company}. Es una llamada comercial; si prefieren que no les llame más, dígamelo. Les llamé el {last} y no pude hablar con {person}. ¿Está ahora?',
  promised:
    'Hola, soy {me}, de {company}. Le llamé el {last} por un tema comercial y quedamos en hablar hoy. ¿Le viene bien ahora? Si prefiere que no le llame más, dígamelo.',
  afterLoom:
    'Hola, soy {me}, de {company}. El {loom} le envié el vídeo con la prueba que hicimos como paciente. ¿Ha podido verlo? ¿Lo vemos juntos 15 minutos, el {day1} a las 10 o el {day2} a las 16? Si prefiere que no le llame más, dígamelo.',
  email:
    'Claro. Mejor que un folleto: les escribo como un paciente y le mando un vídeo con lo que pasa. ¿Le parece bien, y le llamo después para comentarlo?',
  test: 'Hola, buenas tardes. Quería saber el precio de un implante y si se puede pagar a plazos. Gracias.',
}

/** What changes for the other kinds of lists. The scripts not listed here are the same for everyone. */
const SCRIPTS_BY: Partial<Record<ListKind, Partial<Record<ScriptKey, string>>>> = {
  // Contractors: the same follow-up of unanswered quotes, in their words.
  trade: {
    first:
      'Hola, soy {me}, de {company}. Es una llamada comercial; si prefieren que no les llame más, dígamelo. ¿Quién se encarga de los presupuestos que los clientes no contestan? ¿Cuándo le puedo encontrar?',
    boss: 'Cuando un cliente les pide un presupuesto y luego no contesta, ¿quién le vuelve a llamar? … Nosotros automatizamos ese seguimiento. ¿Se lo enseño en 15 minutos, el {day1} a las 10 o el {day2} a las 16?',
    afterLoom:
      'Hola, soy {me}, de {company}. El {loom} le envié el vídeo con la prueba que hicimos como cliente. ¿Ha podido verlo? ¿Lo vemos juntos 15 minutos, el {day1} a las 10 o el {day2} a las 16? Si prefiere que no le llame más, dígamelo.',
    email: 'Claro. Mejor que un folleto: les escribo como un cliente y le mando un vídeo con lo que pasa. ¿Le parece bien, y le llamo después para comentarlo?',
    test: 'Hola, buenas tardes. Quería pedir un presupuesto. ¿Qué datos necesitan y cuánto tardan en enviarlo? Gracias.',
  },
  // Partners work with clinics every day; they are not clients, they can recommend.
  partner: {
    first:
      'Hola, soy {me}, de {company}. Es una llamada comercial; si prefieren que no les llame más, dígamelo. Trabajamos con clínicas, igual que ustedes. ¿Quién lleva las colaboraciones? ¿Cuándo le puedo encontrar?',
    boss: 'Ustedes hablan con clínicas todos los días. Nosotros les automatizamos el seguimiento de los presupuestos que los pacientes no contestan. ¿Le cuento en 15 minutos cómo podríamos colaborar, el {day1} a las 10 o el {day2} a las 16?',
    email: 'Claro, se lo mando hoy. ¿A qué correo, y le llamo después para comentarlo?',
  },
}

export const SCRIPT_KEYS = Object.keys(SCRIPT_NAME) as ScriptKey[]

const ES_DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
/** "martes 22" */
export const esDate = (d: Date | string) => `${ES_DAYS[weekday(new Date(d))]} ${parts(d).d}`

/** Spanish placeholder names from the first version of the scripts still work. */
const ALIAS: Record<string, string> = { yo: 'me', empresa: 'company', persona: 'person', ultimo: 'last', dia1: 'day1', dia2: 'day2' }

/** The name to say: "Apellido Demo Ana (administrador único); Ejemplo Demo Luis" → "Apellido Demo Ana". */
export const personName = (c: Contact) => (c.person ?? '').replace(/\([^)]*\)/g, ' ').split(/[;|]/)[0].replace(/\s+/g, ' ').trim()

export function fillScript(text: string, c: Contact, s: Settings, now = new Date()): string {
  const cal = calOf(s)
  const d1 = nextCallDay(now, cal, true)
  const d2 = nextCallDay(d1, cal, true)
  const vals: Record<string, string> = {
    me: s.me?.trim() || '(your name)',
    company: s.companyBy?.[c.kind ?? 'clinic']?.trim() || s.company?.trim() || '(your company)',
    person: personName(c) || (c.kind === 'partner' ? 'la persona responsable' : 'la persona que lleva los presupuestos'),
    last: c.lastCallAt ? esDate(c.lastCallAt) : 'otro día',
    loom: c.loomAt ? esDate(c.loomAt) : 'otro día',
    day1: ES_DAYS[weekday(d1)],
    day2: ES_DAYS[weekday(d2)],
  }
  return text.replace(/\{(\w+)\}/g, (m, k: string) => vals[ALIAS[k] ?? k] ?? m)
}

/** The opener for where this contact is now. */
export function openerFor(c: Contact, followUp: boolean): ScriptKey {
  // The calls after the Loom. A clinic back from a pause starts again with the first opener.
  if (c.stage === 'loom' || (c.stage === 'test' && c.loomAt)) return 'afterLoom'
  if (followUp) return 'promised'
  if (inRound(c) && nextCallNo(c) > 1) return 'again'
  return 'first'
}

/** The built-in text for a kind of list. */
export const baseScript = (k: ScriptKey, kind: ListKind = 'clinic') => SCRIPTS_BY[kind]?.[k] ?? DEFAULT_SCRIPTS[k]

/** Your own wording for a kind of list. Clinics keep theirs where it always was. */
export const ownScripts = (s: Settings, kind: ListKind = 'clinic') => (kind === 'clinic' ? s.scripts : s.scriptsBy?.[kind]) ?? {}

export const scriptText = (k: ScriptKey, s: Settings, kind: ListKind = 'clinic') => ownScripts(s, kind)[k]?.trim() || baseScript(k, kind)

/** Quick notes offered under the note box. */
export const DEFAULT_CHIPS = [
  'Doctor decides',
  'Manager decides',
  'Better in the morning',
  'Better after 16:00',
  'Already has an agency',
  'Wants an email',
  "Won't say who decides",
  'Voicemail',
]

/** Adds a quick note to the note, or takes it out if it is already there. */
export function toggleChip(note: string, chip: string): string {
  const items = note
    .split(/;\s*/)
    .map((x) => x.trim())
    .filter(Boolean)
  const i = items.indexOf(chip)
  if (i >= 0) items.splice(i, 1)
  else items.push(chip)
  return items.join('; ')
}
