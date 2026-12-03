# SMS Portal|app MCP server

Send and read SMS from your own Android phone through AI agents such as Claude, Cursor or any
other [Model Context Protocol](https://modelcontextprotocol.io) client.

[smsportal.app](https://smsportal.app) turns an Android phone into an SMS gateway: messages go out
from your own number and SIM, and incoming SMS are available through the API. This server exposes
that account to AI agents. It is not affiliated with SMSPortal (Pty) Ltd of South Africa.

## Use the hosted server (recommended)

1. Create an account at [smsportal.app](https://smsportal.app) and pair your Android phone.
2. Add the server to your client and sign in, or use an API key.

### Sign in (OAuth)

Clients that support OAuth need only the address. They open smsportal.app, where you sign in, choose a
phone and see what the app may do. Disconnect it any time in the dashboard under Integrations.

| Address | Access |
|---|---|
| `https://smsportal.app/mcp` | send SMS, read history and incoming SMS, see the phone |
| `https://smsportal.app/mcp-send` | send SMS, check its status, see the phone; **no** access to messages |

```sh
claude mcp add --transport http smsportal https://smsportal.app/mcp
```

### API key

Create a key in the dashboard. Keys work on `/mcp` only and give all tools.

**Claude Code**

```sh
claude mcp add --transport http smsportal https://smsportal.app/mcp \
  --header "Authorization: Bearer $SMSPORTAL_API_KEY"
```

**Claude Desktop and other clients without custom headers** (via `mcp-remote`, Node.js 18+)

```json
{
  "mcpServers": {
    "smsportal": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://smsportal.app/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer YOUR_SMSPORTAL_API_KEY" }
    }
  }
}
```

Step-by-step guide: [smsportal.app/en/integrations/mcp](https://smsportal.app/en/integrations/mcp).

## Tools

| Tool | What it does |
|---|---|
| `smsportal_list_devices` | Phones paired with the account and their last heartbeat and SIM state |
| `smsportal_get_stats` | Sent, received and device totals |
| `smsportal_list_messages` | Search sent and received SMS by text, number, phone, status and time |
| `smsportal_read_received_sms` | Incoming SMS already synchronised by the phone |
| `smsportal_get_send_status` | Per-recipient status of a batch returned by `smsportal_send_sms` |
| `smsportal_send_sms` | Send an exact message to up to 50 E.164 numbers from your phone |

With OAuth you get only the tools of the permissions you allowed; `smsportal_get_stats` needs an API key.
Without permission to read messages, `smsportal_get_send_status` returns ids, recipient, status, times
and error code, never the text.

API acceptance is not proof of delivery; check the send status afterwards. Set
`SMSPORTAL_READ_ONLY=true` to remove the sending tool.

## Run it yourself

```sh
git clone https://github.com/aleksanderem/smsportal-mcp && cd smsportal-mcp
npm ci && npm run build
```

Local (stdio) client entry:

```json
{
  "mcpServers": {
    "smsportal": {
      "command": "node",
      "args": ["/path/to/smsportal-mcp/dist/index.js"],
      "env": { "SMSPORTAL_API_KEY": "YOUR_SMSPORTAL_API_KEY" }
    }
  }
}
```

| Variable | Default | Meaning |
|---|---|---|
| `SMSPORTAL_API_KEY` | — | API key (stdio mode) |
| `SMSPORTAL_API_URL` | `https://smsportal.app/api/v1` | API base URL |
| `SMSPORTAL_READ_ONLY` | `false` | `true` hides the sending tool |
| `SMSPORTAL_PUBLIC_ORIGIN` | `http://localhost:18080` | HTTP mode: public address; the only browser origin allowed |
| `SMSPORTAL_TRUST_PROXY` | `false` | HTTP mode: trust one reverse-proxy hop for the caller address |
| `HOST`, `PORT` | `127.0.0.1`, `3002` | HTTP mode listener |

HTTP mode (`node dist/index.js --http`, or the `Dockerfile`) serves Streamable HTTP at `/mcp` and
`/mcp-send`, takes the API key or access token from `Authorization: Bearer` (or an `x-api-key` header,
for hosts that cannot add the `Bearer` prefix), validates it before every request and rate-limits per
caller network. `SMSPORTAL_PUBLIC_ORIGIN` must be the public address of the installation: access tokens
for any other address are refused.

## Development

```sh
npm ci && npm test
```

Security reports: see [SECURITY.md](SECURITY.md). License: MIT.
