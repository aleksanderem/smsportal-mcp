import { PortalClient, PortalError } from './client.js'

export type Scope = 'sms.send' | 'sms.read' | 'devices.read'
/** What an OAuth access token allows. A plain API key has no such limits. */
export interface TokenAccess { scopes: readonly Scope[]; deviceId: string }

/** The two public addresses and the scopes each can ever give. */
export const ENDPOINTS = [
  { path: '/mcp', scopes: ['sms.send', 'sms.read', 'devices.read'], apiKeys: true },
  { path: '/mcp-send', scopes: ['sms.send', 'devices.read'], apiKeys: false },
] as const satisfies readonly { path: string; scopes: readonly Scope[]; apiKeys: boolean }[]
export type Endpoint = (typeof ENDPOINTS)[number]

const invalid = () => new PortalError(401, 'Invalid access token.')

export const isAccessToken = (key: string): boolean => key.startsWith('mcp_at_')

/**
 * Who is calling: undefined for a valid plain API key, the limits of an access
 * token otherwise. Throws PortalError 401 for anything not meant for this address.
 */
export async function authenticate(client: PortalClient, key: string, endpoint: Endpoint, origin: string): Promise<TokenAccess | undefined> {
  if (!isAccessToken(key)) {
    if (!endpoint.apiKeys) throw invalid()
    await client.request('/gateway/stats')
    return undefined
  }
  let connection: unknown
  try { connection = await client.request('/integrations/connection') } catch (error) {
    // The connection is gone: to the caller that is an invalid token
    throw error instanceof PortalError && [403, 404].includes(error.status) ? invalid() : error
  }
  const { resource, scopes, device_id } = (connection ?? {}) as Record<string, unknown>
  if (resource !== `${origin}${endpoint.path}` || !Array.isArray(scopes)) throw invalid()
  if (typeof device_id !== 'string' || !/^[a-f\d]{24}$/i.test(device_id)) throw invalid()
  return { scopes: endpoint.scopes.filter(scope => scopes.includes(scope)), deviceId: device_id }
}

/** RFC 9728: where the client finds out how to sign in. */
export const challenge = (origin: string, endpoint: Endpoint, badToken: boolean): string =>
  `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${endpoint.path}"${badToken ? ', error="invalid_token"' : ''}`
