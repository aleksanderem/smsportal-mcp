/**
 * Delivery status for a connection that may not read messages. Only the fields
 * listed here leave the server, and only in the expected shape: never the text.
 */
const ID = /^[a-f\d]{24}$/i
const CODE = /^[A-Za-z0-9_.-]{1,64}$/
const PHONE = /^\+?\d{3,15}$/
const TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]{5,15}Z$/
const FIELDS: readonly (readonly [name: string, source: string, shape: RegExp])[] = [
  ['id', '_id', ID],
  ['smsBatchId', 'smsBatch', ID],
  ['recipient', 'recipient', PHONE],
  ['status', 'status', CODE],
  ['requestedAt', 'requestedAt', TIME],
  ['dispatchedAt', 'dispatchedAt', TIME],
  ['sentAt', 'sentAt', TIME],
  ['deliveredAt', 'deliveredAt', TIME],
  ['failedAt', 'failedAt', TIME],
  ['errorCode', 'errorCode', CODE],
]

function safeStatus(message: unknown): Record<string, string> {
  const source = (message ?? {}) as Record<string, unknown>
  return Object.fromEntries(FIELDS.flatMap(([name, field, shape]) => {
    const raw = source[field]
    const value = typeof raw === 'number' ? String(raw) : raw
    return typeof value === 'string' && shape.test(value) ? [[name, value]] : []
  }))
}

export function sendStatus(response: unknown, limit: number, page = 1) {
  const messages = (response as { data?: { messages?: unknown } } | null)?.data?.messages
  const all = Array.isArray(messages) ? messages : []
  return {
    data: all.slice((page - 1) * limit, page * limit).map(safeStatus),
    meta: { page, limit, total: all.length, totalPages: Math.ceil(all.length / limit) },
  }
}
