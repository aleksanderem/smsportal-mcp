import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createHttpApp } from '../dist/http.js'

const ORIGIN = 'http://localhost:18080'
const phone = 'abcdef0123456789abcdef01'
const batch = 'abcdef0123456789abcdef02'
const smsId = 'abcdef0123456789abcdef03'
const SECRET = 'Your code is 998877'
const ALL = ['sms.send', 'sms.read', 'devices.read']
// Access tokens the fixture API knows, with the connection each one describes
const tokens = {
  mcp_at_full: { scopes: ALL, resource: `${ORIGIN}/mcp` },
  mcp_at_send: { scopes: ['sms.send', 'devices.read'], resource: `${ORIGIN}/mcp-send` },
  mcp_at_noread: { scopes: ['sms.send'], resource: `${ORIGIN}/mcp` },
  mcp_at_readonly: { scopes: ['sms.read'], resource: `${ORIGIN}/mcp` },
  mcp_at_devices: { scopes: ['devices.read'], resource: `${ORIGIN}/mcp` },
  // A wrong API answer must not open the inbox on the send-only address
  mcp_at_sendwide: { scopes: ALL, resource: `${ORIGIN}/mcp-send` },
  mcp_at_foreign: { scopes: ALL, resource: 'https://other.example/mcp' },
  mcp_at_noresource: { scopes: ALL },
  mcp_at_badscopes: { scopes: 'sms.send', resource: `${ORIGIN}/mcp` },
  mcp_at_baddevice: { scopes: ALL, resource: `${ORIGIN}/mcp`, device_id: '../../x' },
}
const failing = { mcp_at_gone: 404, mcp_at_limited: 429, mcp_at_down: 500 }
let api, http, base
let requests = []
function listen(server) { return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port))) }
function close(server) { return new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve) }) }
function json(res, code, data) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
const sms = index => ({
  _id: smsId, smsBatch: batch, recipient: `+4850000000${index}`, status: 'failed',
  requestedAt: '2026-12-03T10:00:00.000Z', sentAt: '2026-12-03T10:00:01.000Z', failedAt: '2026-12-03T10:00:02.000Z',
  errorCode: index === 1 ? SECRET : 'NO_SERVICE', errorMessage: `could not send: ${SECRET}`, message: SECRET, encryptedMessage: SECRET,
  metadata: { text: SECRET }, sender: 'x', user: 'u', device: phone,
})
before(async () => {
  api = createServer(async (req, res) => {
    const key = req.headers['x-api-key']
    const { pathname, searchParams } = new URL(req.url, 'http://localhost')
    let body = ''; for await (const chunk of req) body += chunk
    requests.push({ key, path: pathname, query: Object.fromEntries(searchParams), body: body && JSON.parse(body) })
    const known = key === 'plain-key' || tokens[key]
    if (failing[key]) return json(res, failing[key], {})
    if (!known) return json(res, 401, { error: 'SECRET UPSTREAM' })
    if (pathname.endsWith('/integrations/connection')) return json(res, 200, { connection_id: 'c', device_id: phone, ...tokens[key] })
    if (pathname.endsWith('/gateway/stats')) return key === 'plain-key' ? json(res, 200, { data: {} }) : json(res, 403, {})
    if (pathname.endsWith('/send-sms')) return json(res, 200, { data: { smsBatchId: batch } })
    if (pathname.includes('/sms-batch/')) return json(res, 200, { data: { batch: { _id: batch, message: SECRET, recipientPreview: SECRET }, messages: [0, 1, 2].map(sms) } })
    if (pathname.endsWith('/messages')) return json(res, 200, { data: [{ message: SECRET }], meta: {} })
    return json(res, 200, { data: [{ _id: phone }] })
  })
  const apiBase = `http://127.0.0.1:${await listen(api)}/api/v1`
  http = createServer(createHttpApp({ apiBase, publicOrigin: ORIGIN, requestsPerMinute: 1000 }))
  base = `http://127.0.0.1:${await listen(http)}`
})
after(async () => { await close(http); await close(api) })
const post = (path, headers = {}) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
})
const bearer = token => ({ authorization: `Bearer ${token}` })
async function connect(path, token) {
  const client = new Client({ name: 'oauth-test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(base + path), { requestInit: { headers: bearer(token) } }))
  return client
}
async function toolsOf(path, token) {
  const client = await connect(path, token)
  try { return (await client.listTools()).tools.map(t => t.name.replace('smsportal_', '')).sort() } finally { await client.close() }
}
const data = result => JSON.parse(result.content[0].text)

test('401 without a token points at the metadata of the address that was called', async () => {
  for (const path of ['/mcp', '/mcp-send']) {
    const res = await post(path)
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('www-authenticate'), `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource${path}"`)
    assert.equal(res.headers.get('access-control-allow-origin'), null)
  }
})
test('401 for a bad token also says invalid_token', async () => {
  for (const [path, token] of [['/mcp', 'mcp_at_unknown'], ['/mcp', 'bad-plain-key'], ['/mcp-send', 'mcp_at_unknown'], ['/mcp', 'mcp_at_gone']]) {
    const res = await post(path, bearer(token))
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('www-authenticate'), `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource${path}", error="invalid_token"`)
    assert.doesNotMatch(await res.text(), /SECRET/)
  }
})
test('a token for another resource is refused on both addresses', async () => {
  for (const [path, token] of [['/mcp', 'mcp_at_send'], ['/mcp-send', 'mcp_at_full'], ['/mcp', 'mcp_at_foreign'], ['/mcp-send', 'mcp_at_foreign'], ['/mcp', 'mcp_at_noresource'], ['/mcp', 'mcp_at_badscopes'], ['/mcp', 'mcp_at_baddevice']]) {
    const res = await post(path, bearer(token))
    assert.deepEqual([path, token, res.status], [path, token, 401])
    assert.match(res.headers.get('www-authenticate'), /error="invalid_token"/)
  }
})
test('a trailing slash or letter case does not move a token to another resource', async () => {
  assert.equal((await post('/mcp-send/', bearer('mcp_at_full'))).status, 401)
  assert.equal((await post('/MCP-SEND', bearer('mcp_at_full'))).status, 401)
  assert.equal((await post('/MCP/', bearer('mcp_at_send'))).status, 401)
})
test('a plain API key is refused on /mcp-send without asking the API', async () => {
  requests = []
  for (const headers of [bearer('plain-key'), { 'x-api-key': 'plain-key' }]) assert.equal((await post('/mcp-send', headers)).status, 401)
  assert.equal(requests.length, 0)
})
test('a plain API key works on /mcp as before: checked with stats, six tools', async () => {
  requests = []
  assert.equal((await toolsOf('/mcp', 'plain-key')).length, 6)
  assert.ok(requests.every(r => r.path.endsWith('/gateway/stats')))
})
test('an OAuth token is checked with the connection, never with stats', async () => {
  requests = []
  await toolsOf('/mcp', 'mcp_at_full')
  assert.ok(requests.length > 0 && requests.every(r => r.path.endsWith('/integrations/connection')))
})
test('API trouble is not reported as a bad token', async () => {
  assert.equal((await post('/mcp', bearer('mcp_at_limited'))).status, 429)
  assert.equal((await post('/mcp', bearer('mcp_at_down'))).status, 503)
})
test('tools follow the scopes', async () => {
  assert.deepEqual(await toolsOf('/mcp', 'mcp_at_full'), ['get_send_status', 'list_devices', 'list_messages', 'read_received_sms', 'send_sms'])
  assert.deepEqual(await toolsOf('/mcp', 'mcp_at_noread'), ['get_send_status', 'send_sms'])
  assert.deepEqual(await toolsOf('/mcp', 'mcp_at_readonly'), ['get_send_status', 'list_messages', 'read_received_sms'])
  assert.deepEqual(await toolsOf('/mcp', 'mcp_at_devices'), ['list_devices'])
  for (const token of ['mcp_at_send', 'mcp_at_sendwide']) assert.deepEqual(await toolsOf('/mcp-send', token), ['get_send_status', 'list_devices', 'send_sms'])
})
test('a hidden tool cannot be called by name', async () => {
  const client = await connect('/mcp-send', 'mcp_at_sendwide')
  try {
    requests = []
    for (const name of ['smsportal_list_messages', 'smsportal_read_received_sms', 'smsportal_get_stats']) {
      const result = await client.callTool({ name, arguments: {} }).catch(error => ({ isError: true, error }))
      assert.equal(result.isError, true)
    }
    assert.ok(requests.every(r => r.path.endsWith('/integrations/connection')))
  } finally { await client.close() }
})
test('send status without sms.read never contains message text', async () => {
  for (const [path, token] of [['/mcp-send', 'mcp_at_send'], ['/mcp', 'mcp_at_noread']]) {
    const client = await connect(path, token)
    try {
      const result = await client.callTool({ name: 'smsportal_get_send_status', arguments: { sms_batch_id: batch, limit: 2 } })
      assert.equal(requests.at(-1).path, `/api/v1/gateway/devices/${phone}/sms-batch/${batch}`)
      assert.doesNotMatch(JSON.stringify(result), /998877/)
      const times = { requestedAt: '2026-12-03T10:00:00.000Z', sentAt: '2026-12-03T10:00:01.000Z', failedAt: '2026-12-03T10:00:02.000Z' }
      assert.deepEqual(data(result), {
        data: [
          { id: smsId, smsBatchId: batch, recipient: '+48500000000', status: 'failed', ...times, errorCode: 'NO_SERVICE' },
          { id: smsId, smsBatchId: batch, recipient: '+48500000001', status: 'failed', ...times },
        ],
        meta: { page: 1, limit: 2, total: 3, totalPages: 2 },
      })
      const second = data(await client.callTool({ name: 'smsportal_get_send_status', arguments: { sms_batch_id: batch, limit: 2, page: 2 } }))
      assert.deepEqual(second.data.map(m => m.recipient), ['+48500000002'])
    } finally { await client.close() }
  }
})
test('send status with sms.read uses the message history', async () => {
  const client = await connect('/mcp', 'mcp_at_full')
  try {
    await client.callTool({ name: 'smsportal_get_send_status', arguments: { sms_batch_id: batch } })
    assert.equal(requests.at(-1).path, '/api/v1/gateway/messages'); assert.equal(requests.at(-1).query.smsBatchId, batch)
  } finally { await client.close() }
})
test('sending works with a token and leaves the phone to the API', async () => {
  const client = await connect('/mcp-send', 'mcp_at_send')
  try {
    const result = await client.callTool({ name: 'smsportal_send_sms', arguments: { recipients: ['+48123456789'], message: 'x' } })
    assert.equal(data(result).accepted, true)
    assert.deepEqual(requests.at(-1).body, { recipients: ['+48123456789'], message: 'x' })
  } finally { await client.close() }
})
test('both addresses share the Origin check and the request limit', async () => {
  for (const path of ['/mcp', '/mcp-send']) {
    assert.equal((await post(path, { ...bearer('mcp_at_full'), origin: 'https://evil.example' })).status, 403)
    assert.equal((await fetch(base + path)).status, 405)
  }
  const limited = createServer(createHttpApp({ apiBase: 'http://127.0.0.1:1/api/v1', publicOrigin: ORIGIN, requestsPerMinute: 1 }))
  const url = `http://127.0.0.1:${await listen(limited)}`
  try {
    assert.equal((await fetch(`${url}/mcp`, { method: 'POST' })).status, 401)
    assert.equal((await fetch(`${url}/mcp-send`, { method: 'POST' })).status, 429)
  } finally { await close(limited) }
})
test('every tool has a title and explicit hints', async () => {
  const client = await connect('/mcp', 'plain-key')
  try {
    for (const tool of (await client.listTools()).tools) {
      assert.ok(tool.title, tool.name)
      for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof tool.annotations[hint], 'boolean', `${tool.name} ${hint}`)
    }
  } finally { await client.close() }
})
test('the version is the same everywhere and the header is optional', async () => {
  const read = name => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url)))
  const client = await connect('/mcp', 'plain-key')
  try { assert.equal(client.getServerVersion().version, '1.1.0') } finally { await client.close() }
  assert.equal(read('package.json').version, '1.1.0')
  assert.equal(read('package-lock.json').version, '1.1.0')
  assert.equal(read('package-lock.json').packages[''].version, '1.1.0')
  assert.equal(read('server.json').version, '1.1.0')
  assert.equal(read('server.json').remotes[0].headers[0].isRequired, false)
})
