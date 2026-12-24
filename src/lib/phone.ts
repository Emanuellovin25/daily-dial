/** Splits a cell that holds several numbers: "912 345 678 / 600 000 000". */
const split = (raw: unknown) =>
  String(raw ?? '')
    .split(/[\/;,|\n·]| [oy] | or /i)
    .map((x) => x.trim())
    .filter(Boolean)

/**
 * Normalises a phone number to E.164 (+34612345678).
 * Returns null when it cannot be a real number. For Spain that means nine digits starting with 5 to 9:
 * some lists hold clinics from other countries, and those numbers must not be dialled as Spanish ones.
 */
export function normalizePhone(raw: unknown, countryCode = '34'): string | null {
  const s = split(raw)[0]
  if (!s) return null
  const plus = s.startsWith('+') || s.startsWith('00')
  let digits = s.replace(/\D/g, '')
  if (s.startsWith('00')) digits = digits.slice(2)
  if (digits.length < 6 || digits.length > 15) return null
  const full = plus || (digits.startsWith(countryCode) && digits.length > 9) ? digits : countryCode + digits.replace(/^0+/, '')
  if (full.startsWith('34') && !/^34[5-9]\d{8}$/.test(full)) return null
  return '+' + full
}

/** Every usable number in a cell, without repeats. */
export const normalizePhones = (raw: unknown, countryCode = '34'): string[] => [
  ...new Set(split(raw).map((x) => normalizePhone(x, countryCode)).filter((x): x is string => !!x)),
]

/** "+34911222333" → "+34 911 22 23 33" for Spanish numbers, otherwise unchanged. */
export function formatPhone(e164: string): string {
  const m = e164.match(/^\+34(\d{3})(\d{2})(\d{2})(\d{2})$/)
  if (m) return `+34 ${m[1]} ${m[2]} ${m[3]} ${m[4]}`
  return e164
}
