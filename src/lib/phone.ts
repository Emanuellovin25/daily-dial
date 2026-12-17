/**
 * Normalises a phone number to E.164 (+34612345678).
 * Returns null when it cannot be a real number.
 */
export function normalizePhone(raw: unknown, countryCode = '34'): string | null {
  if (raw === null || raw === undefined) return null
  let s = String(raw).trim()
  if (!s) return null
  // Take the first number when a cell holds several ("912 345 678 / 600 000 000").
  s = s.split(/[\/;,|]| o | or /i)[0]
  const plus = s.startsWith('+') || s.startsWith('00')
  let digits = s.replace(/\D/g, '')
  if (s.startsWith('00')) digits = digits.slice(2)
  if (digits.length < 6 || digits.length > 15) return null
  if (plus) return '+' + digits
  if (digits.startsWith(countryCode) && digits.length > 9) return '+' + digits
  return '+' + countryCode + digits.replace(/^0+/, '')
}

/** "+34911222333" → "+34 911 22 23 33" for Spanish numbers, otherwise unchanged. */
export function formatPhone(e164: string): string {
  const m = e164.match(/^\+34(\d{3})(\d{2})(\d{2})(\d{2})$/)
  if (m) return `+34 ${m[1]} ${m[2]} ${m[3]} ${m[4]}`
  return e164
}
