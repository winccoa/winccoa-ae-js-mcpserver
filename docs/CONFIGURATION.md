# Configuration Guide

Complete reference for all `.env` configuration options.

## Overview

The MCP server is configured via environment variables in the `.env` file. Copy `.env.example` to `.env` and adjust settings for your environment.

## Required Settings

### API Authentication

```env
# REQUIRED: Generate secure token
# Command: openssl rand -hex 32
MCP_API_TOKEN=your-secure-token-here
```

**Security Note:** Never commit this token to version control. Each deployment should use a unique token.

## Server Configuration

### Connection Settings

```env
# Server mode: 'http' or 'stdio'
MCP_MODE=http

# HTTP server settings (when MCP_MODE=http)
MCP_HTTP_PORT=3000
MCP_HTTP_HOST=0.0.0.0

# Authentication type: 'bearer' or 'api-key'  
MCP_AUTH_TYPE=bearer
```

### Server Modes

**HTTP Mode** (`MCP_MODE=http`)
- **Use case:** Remote AI clients, production deployment
- **Pros:** Network accessible, multiple clients
- **Cons:** Requires network security

**STDIO Mode** (`MCP_MODE=stdio`)
- **Use case:** Direct process communication
- **Pros:** More secure, no network exposure  
- **Cons:** Single client, local only

## Security Settings

### Rate Limiting

```env
# Enable/disable rate limiting
RATE_LIMIT_ENABLED=true

# Time window in milliseconds (default: 1 minute)
RATE_LIMIT_WINDOW_MS=60000

# Maximum requests per window
RATE_LIMIT_MAX=100
```

- The limit counts HTTP requests to `/mcp` per client IP, not tool calls only: every tool call is one
  request, and so are `initialize`, notifications, and the `GET` (SSE stream) and `DELETE` (session
  end) requests a client sends.
  Requests rejected with 401 or 403 count too, because the limiter runs before the IP filter and
  authentication, so a client with a wrong token still uses up the quota.
- Clients behind the same IP share one limit, for example several users behind a reverse proxy.
- 100 per minute fits interactive use. Engineering sessions that create and configure many
  datapoints exceed it quickly, because `create-datapoint`, `archive-set` and `alarm-set` handle one
  datapoint element per call (a project with 166 datapoint elements took about 380 calls to create
  types, datapoints, metadata and archive settings). For such sessions raise `RATE_LIMIT_MAX` (or
  `RATE_LIMIT_WINDOW_MS`) for the duration of the work, keep the server bound to `127.0.0.1` or
  behind the IP filter, and set it back afterwards.

A request over the limit gets HTTP 429 with a `Retry-After` header (seconds) and a JSON-RPC 2.0 error body, so MCP clients can parse it:

```json
{
  "jsonrpc": "2.0",
  "error": {
    "code": -32029,
    "message": "Too many requests: rate limit exceeded, retry after 42 s",
    "data": { "retryAfterSeconds": 42, "limit": 100, "windowMs": 60000 }
  },
  "id": 3
}
```

`id` is the request's id; it is `null` for batches, notifications, GET/DELETE requests and requests without a string or number id.

### IP Filtering

```env
# Enable IP filtering
IP_FILTER_ENABLED=false

# Allowed IPs (comma-separated)
IP_WHITELIST=192.168.1.10,192.168.1.20

# Blocked IPs (comma-separated)  
IP_BLACKLIST=192.168.1.100
```

### Request Size Limits

Two caps bound what a single request can make the server allocate
([GHSA-46jr-4wx8-v453](https://github.com/advisories/GHSA-46jr-4wx8-v453)).

```env
# Max array elements + object keys in one tool call's arguments, summed over
# all nesting levels (HTTP and STDIO). Default: 1000
MCP_MAX_TOOL_INPUT_ELEMENTS=1000

# Max HTTP request body size (HTTP mode only). Bytes, or with a kb/mb suffix.
# Default: 1mb
MCP_MAX_REQUEST_BODY=1mb
```

- A tool call over the element limit is rejected with an `isError` result
  ("arguments contain more than the maximum of N elements"); the tool is not run.
- A body over `MCP_MAX_REQUEST_BODY` gets HTTP `413` with a JSON-RPC error body.
- A batch `dpSet` costs about 3 elements per datapoint (the entry plus its `dpeName` and `value`
  keys), a batch `dpGet` about 1. The default of 1000 fits the recommended maximum of 300
  datapoints per `dpGet`/`dpSet` call (about 900 elements for `dpSet`). Split larger batches into
  several calls. Typical calls use fewer than 100 elements. Raise the limit only if you really
  need larger calls.
- Invalid values (zero, negative, non-numeric) stop the server at startup with a clear message;
  a limit can not be switched off.
- Tools that accept JSON as a string (for example `dpSet`) are only bounded by the body limit.

### CORS Settings

```env
# Enable CORS for web clients
MCP_CORS_ENABLED=false

# Allowed origins (comma-separated or *)
MCP_CORS_ORIGINS=*

# Allow credentials in CORS requests
MCP_CORS_CREDENTIALS=false
```

### SSL/TLS Configuration

```env
# Enable HTTPS
MCP_SSL_ENABLED=false

# Certificate files (absolute paths)
MCP_SSL_CERT_PATH=/path/to/cert.pem
MCP_SSL_KEY_PATH=/path/to/key.pem
MCP_SSL_CA_PATH=/path/to/ca.pem
```

## WinCC OA Settings

### Project Path

```env
# WinCC OA project directory (optional override)
# WINCCOA_PROJ_PATH=/opt/projects/MyPlant
```

Tools that write into the project - currently the icon tools, which store custom icons in
`<project>/data/WebUI/icons/` - need the project directory. By default it is the project path
reported by the WinCC OA JavaScript manager (`winccoa.getPaths()`), so normally nothing needs to be
set. Resolution order:

1. `WINCCOA_PROJ_PATH`, if set
2. the project path reported by the WinCC OA manager
3. `PVSS_II` (set by WinCC OA in the manager process, `<project>/config/config`)
4. the nearest parent directory of the server files that contains `config/config`

The path in use is logged once at startup (`Icon tools: project path ... (from ...)`). If none can be
determined, the icon tools return an error explaining how to set it instead of failing to load.

### Field Selection

```env
# Industry field for AI context
WINCCOA_FIELD=default
```

**Available Fields:**
- `default` - General WinCC OA guidance
- `oil` - Oil & Gas industry specifics  
- `transport` - Transportation systems guidance

### Project Instructions

```env
# Path to project-specific instructions (optional)
# Relative to WinCC OA project directory
WINCCOA_PROJECT_INSTRUCTIONS=./config/my-plant-rules.md
```

**Example Project Instructions File:**
```markdown
# My Plant - Custom Rules

## Equipment Naming
- All reactors: `REACTOR_R[0-9]{3}_*`
- Compressors: `COMP_[ABC][0-9]{2}_*`

## Operational Limits
- Target efficiency Unit 100: 92-95%
- Steam pressure: 15-18 bar
- Reactor temp: 300-350°C
```

### Pmon Configuration

Configure connection to Pmon for manager control tools.

```env
# Pmon TCP connection (optional - defaults shown)
WINCCOA_PMON_HOST=localhost
WINCCOA_PMON_PORT=4999

# Pmon authentication (optional - leave empty for no auth)
WINCCOA_PMON_USER=
WINCCOA_PMON_PASSWORD=
```

**Note:** Pmon configuration is only required when using manager tools (`manager/*`).

## Tool Configuration

```env
# Tools to load (comma-separated, no .js extension)
TOOLS=datapoints/dp_basic,datapoints/dp_create,datapoints/dp_set,datapoints/dp_types
```

**Tool Categories:**
- `datapoints/*` - Datapoint operations (dp_basic, dp_create, dp_set, dp_types, dp_type_create)
- `opcua/*` - OPC UA connections (opcua_connection, opcua_address)
- `mqtt/*` - MQTT broker connection and topic mapping
- `alarms/*` - Alarm configuration (alarm_set, alarm_delete)
- `archive/*` - Historical data (archive_query, archive_set, archive_delete)
- `common/*` - Common attributes (common_query, common_set, common_delete)
- `pv_range/*` - Value ranges (pv_range_query, pv_range_set, pv_range_delete)
- `manager/*` - Process control (manager_list, manager_control, manager_add, manager_remove, manager_properties)
- `dashboards/*` - Visualization (dashboard, widget)
- `icons/*` - Icon management (icon)

**Custom Tools:**
Add your own tools by placing them in `tools/[category]/[name].ts` and including `[category]/[name]` in the TOOLS list.

## Example Configurations

### Development Setup (Read-Only)

```env
MCP_API_TOKEN=dev-token-12345
MCP_MODE=http
MCP_HTTP_PORT=3000
MCP_HTTP_HOST=127.0.0.1
WINCCOA_FIELD=default
TOOLS=datapoints/dp_basic,datapoints/dp_types,archive/archive_query,common/common_query,pv_range/pv_range_query,manager/manager_list
RATE_LIMIT_ENABLED=false
```

### Production Setup

```env
MCP_API_TOKEN=prod-secure-token-67890
MCP_MODE=http
MCP_HTTP_PORT=3000
MCP_HTTP_HOST=0.0.0.0
WINCCOA_FIELD=oil
WINCCOA_PROJECT_INSTRUCTIONS=./config/refinery-rules.md
TOOLS=datapoints/dp_basic,datapoints/dp_create,datapoints/dp_set,datapoints/dp_types,opcua/opcua_connection,opcua/opcua_address,alarms/alarm_set,archive/archive_query,archive/archive_set,common/common_query,common/common_set
RATE_LIMIT_ENABLED=true
RATE_LIMIT_MAX=50
IP_FILTER_ENABLED=true
IP_WHITELIST=192.168.10.100,192.168.10.101
```

### Secure Remote Setup

```env
MCP_API_TOKEN=remote-secure-token-abcdef
MCP_MODE=http
MCP_HTTP_PORT=3000
MCP_HTTP_HOST=0.0.0.0
MCP_SSL_ENABLED=true
MCP_SSL_CERT_PATH=/etc/ssl/certs/mcp-server.pem
MCP_SSL_KEY_PATH=/etc/ssl/private/mcp-server.key
WINCCOA_FIELD=transport
RATE_LIMIT_ENABLED=true
RATE_LIMIT_MAX=30
IP_FILTER_ENABLED=true
IP_WHITELIST=10.0.1.50
```

## Environment Variable Precedence

1. **Process Environment** - System environment variables
2. **`.env` File** - Project-specific settings  
3. **Default Values** - Built-in fallbacks

## Security Best Practices

### Token Management
- **Generate strong tokens:** Use `openssl rand -hex 32`
- **Rotate regularly:** Change tokens periodically
- **Secure storage:** Never commit to version control
- **Environment specific:** Different tokens per environment

### Network Security  
- **Restrict access:** Use IP whitelist in production
- **Enable rate limiting:** Prevent abuse
- **Use HTTPS:** Enable SSL for remote access
- **Firewall rules:** Limit port access

### Monitoring
- **Enable logging:** Monitor access patterns
- **Rate limit alerts:** Detect unusual activity
- **Token usage:** Track API usage per token

## Troubleshooting Configuration

**"Invalid token" errors**
- Verify `MCP_API_TOKEN` is set correctly
- Check token matches client configuration
- Ensure no extra spaces or characters

**"Port already in use"**
- Change `MCP_HTTP_PORT` to available port
- Check for conflicting services
- Verify firewall rules

**"Field not found" errors**
- Verify `WINCCOA_FIELD` value is valid (`default`, `oil`, `transport`)
- Check `src/fields/[fieldname].md` file exists

**SSL certificate errors**
- Verify certificate file paths are correct
- Check file permissions
- Ensure certificates are valid and not expired