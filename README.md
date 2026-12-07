# WinCC OA MCP Server

**AI Integration for Industrial Automation**

This Model Context Protocol (MCP) server connects AI assistants to WinCC OA SCADA systems, enabling intelligent automation and monitoring for industrial environments.

## Quick Start

**Ask your AI:**
- "Show me all temperature values in the plant"
- "Which pumps are currently running?"
- "Set the setpoint for pump P-101 to 50%"
- "Create a production report for today"
- 
## ⚠️ Warning

**This tool can modify your WinCC OA system configuration and runtime data.** Changes made through this MCP server directly affect your SCADA system and connected industrial processes. Use at your own risk and ensure proper testing in a safe environment before deploying to production systems.

**To prevent write operations to SCADA configuration and runtime data**, exclude these tool categories from your configuration:
- **Datapoints**: `datapoints/dp_set`, `datapoints/dp_create`, `datapoints/dp_type_create`
- **Alarms**: `alarms/alarm_set`, `alarms/alarm_delete`
- **Archives**: `archive/archive_set`, `archive/archive_delete`
- **Common Config**: `common/common_set`, `common/common_delete`
- **PV Ranges**: `pv_range/pv_range_set`, `pv_range/pv_range_delete`
- **Managers**: `manager/manager_control`, `manager/manager_add`, `manager/manager_remove`, `manager/manager_properties`
- **Dashboards**: `dashboards/dashboard`, `dashboards/widget`
- **OPC UA**: `opcua/opcua_connection`, `opcua/opcua_address`
- **MQTT**: `mqtt/mqtt_connection`
- **Modbus**: `modbus/modbus_address`

**Note**: Icon tools (`icons/icon`) create/delete SVG files but don't modify SCADA data.

Example read-only configuration:
```env
# Only include read operations
TOOLS=datapoints/dp_basic,datapoints/dp_types,archive/archive_query,common/common_query,pv_range/pv_range_query,manager/manager_list,opcua/opcua_connection
```

## 🔐 Cybersecurity information

In order to protect plants, systems, machines and networks against cyber threats, it is necessary to
implement – and continuously maintain – a holistic, state-of-the-art industrial cybersecurity concept.
Siemens' products and solutions constitute one element of such a concept. For more information about
industrial cybersecurity, please visit www.siemens.com/cybersecurity-industry.

See [LEGAL_INFO.md](LEGAL_INFO.md) for the full cybersecurity information and the application-example
terms of use. Note in particular that this server's HTTP transport is **unencrypted by default** — see
[Transport security](#remote-host-transport-security) below. If you connect through the `mcp-remote`
bridge, also read the [`mcp-remote` security note](#mcp-remote-security-note).

To report a vulnerability in this server, see [SECURITY.md](SECURITY.md): vulnerabilities are reported
to Siemens ProductCERT only, never through public issues.

## ℹ️ Version Requirements

**Dashboard Tools Requirement:** The dashboard-related tools require **WinCC OA version 3.21 or higher**. If you are using an earlier version of WinCC OA, these tools will not be available. Other tools and features will continue to work with earlier versions.

## Prerequisites

This MCP server requires an AI tool that supports Model Context Protocol (MCP) servers. It works with any AI tool that has MCP support. For instructions on how to configure an MCP server in your specific AI tool, please refer to your tools documentation.

For this guide, we'll use Claude Desktop as an example. [Download Claude Desktop](https://claude.ai/download)

For detailed prerequisites, see **[📋 Prerequisites Guide](docs/PREREQUISITES.md)**.



### 1. Install

Navigate to your WinCC OA projects javascript directory and create a folder for the MCP server. We use `mcpWinCCOA` as the folder name throughout this documentation:

**Windows & Linux:**
```cmd
cd <OA_ProjPath>\javascript
mkdir mcpWinCCOA
cd mcpWinCCOA
```

Then install the required packages:

```bash
npm install @etm-professional-control/winccoa-mcp-server
```

Run the setup step to copy the server files into the project directory:

```bash
npx winccoa-mcp-install
```

**npm 12 and later do not run install scripts by default**, so this step is required there; on older npm
the files are copied automatically and running it again is harmless (it keeps your `.env`, `systemprompt.md` and
any edited files in `fields/`). Alternatively, approve the package's install script once and re-install:

```bash
npm install-scripts approve @etm-professional-control/winccoa-mcp-server
```

(or allow it through the `allowScripts` setting in your npm configuration).

Install the WinCC OA JavaScript Manager package from your local WinCC OA installation. The path depends on your WinCC OA version and installation:

**WinCC OA 3.20** (default path):
```bash
npm install file:C:/Siemens/Automation/WinCC_OA/3.20/javascript/winccoa-manager
```

**WinCC OA 3.21** (default path):
```cmd
npm install file:"C:\Program Files\Siemens\WinCC_OA\3.21\javascript\winccoa-manager"
```

### 2. Configure

Create configuration file from template:

**Windows:**
```cmd
copy .env.example .env
notepad .env
```

**Linux/macOS:**
```bash
cp .env.example .env
nano .env  # or use your preferred editor
```

**Minimal .env setup:**
```env
# IMPORTANT: This token MUST match the token in Claude Desktop config!
# IMPORTANT: You can use any string as token (e.g., "my-secret-token-123")
# For better security, generate a random token:
# Windows:
#   - PowerShell: -join ((1..64) | ForEach {'{0:X}' -f (Get-Random -Max 16)})
#   - Node.js: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# Linux/macOS:
#   - openssl rand -hex 32
#   - pwgen 64 1
#   - node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
MCP_API_TOKEN=your-secure-token-here

# Choose industry context
WINCCOA_FIELD=default  # or 'oil', 'transport'

# Configure available tools (examples - see docs/TOOLS.md for complete list)
# Full feature set
TOOLS=datapoints/dp_basic,datapoints/dp_set,opcua/opcua_connection,mqtt/mqtt_connection,dashboards/dashboard,manager/manager_list
# Default: Read-only monitoring (safe starting point)
TOOLS=datapoints/dp_basic,datapoints/dp_types,archive/archive_query,common/common_query,pv_range/pv_range_query,manager/manager_list

# Dashboard-focused setup (includes write operations)
# TOOLS=datapoints/dp_basic,dashboards/dashboard,dashboards/widget,icons/icon

# Manager control setup (includes write operations)
# TOOLS=manager/manager_list,manager/manager_control,manager/manager_add

# Full feature set (includes all write operations - use with caution)
# TOOLS=datapoints/dp_basic,datapoints/dp_set,opcua/opcua_connection,dashboards/dashboard,manager/manager_list
```

### 3. Start Server

Add JavaScript Manager in WinCC OA:
- **Manager Type:** JavaScript Manager  
- **Script Path:** `mcpWinCCOA/index_http.js`

### 4. Connect Claude Desktop

**To access the configuration file:**
1. Open Claude Desktop
2. Click the menu (☰) in the upper left corner
3. Navigate to File → Settings
4. Go to the Developer section
5. Click "Edit Config" to open the configuration file

Edit the configuration file:

```json
{
  "mcpServers": {
    "winccoa": {
      "command": "npx",
      "args": ["mcp-remote@0.14.3", "http://localhost:3000/mcp", "--header", "Authorization: Bearer YOUR_TOKEN_HERE"]
    }
  }
}
```

**⚠️ IMPORTANT:** Replace `YOUR_TOKEN_HERE` with the exact same token from your `.env` file's `MCP_API_TOKEN`. The tokens must match exactly!

**🔒 Transport security:** the `http://localhost:3000/mcp` URL above is plain HTTP. That is acceptable **only** because the traffic never leaves the machine. As soon as the server and the client are on different hosts, the bearer token and every request and response cross the network in clear text — see [Remote Host](#remote-host-transport-security) below and enable TLS.

<a id="mcp-remote-security-note"></a>
> **🔒 `mcp-remote` security note.** `mcp-remote` is a third-party bridge with two reported
> OAuth-discovery issues, both CWE-918 (server-side request forgery): CVE-2026-51994 (critical, CVSS 9.1,
> `resource_metadata`) and CVE-2026-51995 (high, CVSS 7.5, authorization-server metadata). An endpoint
> that answers with a `401` challenge can make the bridge fetch metadata from an origin of the
> endpoint's choosing, and the bridge may send the statically configured `Authorization: Bearer` token
> along to that origin. The published records list 0.1.32 to 0.1.38. A fix is listed only for
> CVE-2026-51995 (0.1.39, which according to the reporter changes scope handling only);
> CVE-2026-51994 has no fixed release. The reporter
> [states](https://github.com/winccoa/winccoa-ae-js-mcpserver/issues/40) that both behaviours still
> reproduce on 0.14.3 (the version pinned here) and on the latest 0.16.5. We have not verified this
> ourselves, so the pin stays at 0.14.3 until a fix is verified.
>
> **All clients:**
>
> - Use `https://` (TLS) for every non-`localhost` connection. Plain `http://` is only for `localhost`
>   or a network you fully control, because the token travels in clear text (see
>   [Remote Host](#remote-host-transport-security)).
> - Prefer a client with native Streamable HTTP support, for example `claude mcp add --transport http …`
>   in [Claude Code](#5-connect-claude-code-cli). It avoids the `mcp-remote` bridge and these two CVEs.
> - Use a dedicated MCP token (`MCP_API_TOKEN`) that is used for nothing else, enable only the tools you
>   need (see the Warning section above), and rotate the token regularly and whenever you suspect
>   exposure.
>
> **If you use `mcp-remote` (for example with Claude Desktop):**
>
> - Point it only at a WinCC OA MCP server you operate and trust, over `https://`. A malicious endpoint,
>   or an on-path attacker on a plain-HTTP connection, can trigger the discovery.
> - Avoid `--allow-http` except for `localhost`, where it is not needed. If you still use it on a
>   network you fully control, treat the token as exposed.
> - Restrict the client host's outbound network access to the WinCC OA server.

**Windows Path Issue:** If you encounter the error `"C:\Program" is either misspelled or could not be found`, use this alternative configuration:

```json
{
  "mcpServers": {
    "winccoa": {
      "command": "cmd",
      "args": ["/c", "npx", "mcp-remote@0.14.3", "http://localhost:3000/mcp", "--header", "Authorization: Bearer YOUR_TOKEN_HERE"]
    }
  }
}
```

This method uses `cmd` to properly handle paths with spaces in Windows.

**Note:** After modifying the configuration, you must restart Claude Desktop completely:
- On Windows: Close Claude through the task-tray menu by selecting "Exit", or end the task in Task Manager if needed
- On macOS/Linux: Quit Claude Desktop completely and restart

<a id="remote-host-transport-security"></a>
**Remote Host:** When connecting to a remote WinCC OA server (not `localhost`), the transport is no longer local.

> **🔒 Enable TLS before doing this.** `--allow-http` tells the client to accept an unencrypted
> connection: the `Authorization: Bearer` token, all datapoint values and all configuration changes
> travel the network in clear text, and can be captured and replayed by anyone able to observe the
> traffic. The server itself prints a `[SECURITY WARNING]` at startup when it binds a non-loopback
> address without TLS.
>
> Configure TLS on the server (`MCP_SSL_ENABLED`, `MCP_SSL_CERT_PATH`, `MCP_SSL_KEY_PATH` — see
> [Configuration](docs/CONFIGURATION.md#ssltls-configuration)), then use an `https://` URL and **drop
> `--allow-http`**:
>
> ```json
> "args": ["mcp-remote@0.14.3", "https://winccoaserver:3000/mcp", "--header", "Authorization: Bearer YOUR_TOKEN_HERE"]
> ```
>
> Use `--allow-http` only on a network you fully control, and treat the token as compromised if you do.
> Over plain HTTP an on-path attacker can also trigger `mcp-remote`'s OAuth discovery and capture the
> token — see the [`mcp-remote` security note](#mcp-remote-security-note).

If you accept that risk, add the `--allow-http` flag to the `mcp-remote` args:

```json
{
  "mcpServers": {
    "winccoa": {
      "command": "npx",
      "args": ["mcp-remote@0.14.3", "http://winccoaserver:3000/mcp", "--header", "Authorization: Bearer YOUR_TOKEN_HERE", "--allow-http"]
    }
  }
}
```

### 5. Connect Claude Code (CLI)

If you are using [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (the CLI), you can add the MCP server directly from your terminal:

```bash
claude mcp add --transport http winccoa http://localhost:3000/mcp --header "Authorization: Bearer your-secure-token-here"
```

**Remote Host:** With TLS configured on the server, use the `https://` URL — no extra flag is needed:

```bash
claude mcp add --transport http winccoa https://winccoaserver:3000/mcp --header "Authorization: Bearer your-secure-token-here"
```

`claude mcp add` also accepts an `http://` URL without an extra flag.

> **🔒** Over plain HTTP the bearer token and all traffic cross the network in clear text. Only do this on a network you fully control; otherwise enable TLS and use `https://`.

## Documentation

- **[📦 Installation Guide](docs/INSTALLATION.md)** - Complete setup instructions
- **[⚙️ Configuration](docs/CONFIGURATION.md)** - All .env options and server modes  
- **[🔧 Tools](docs/TOOLS.md)** - Available tools and custom development
- **[📝 Instructions](docs/INSTRUCTIONS.md)** - Industry templates and project customization
- **[🔍 Troubleshooting](docs/TROUBLESHOOTING.md)** - Common issues and limitations

## Features

✅ **Secure API** - Token-based authentication
✅ **Industry Templates** - Pre-configured for Oil & Gas, Transportation
✅ **Custom Tools** - Extend with your own WinCC OA integrations
✅ **Project Rules** - Plant-specific AI guidance
✅ **Dynamic Loading** - Configure only needed tools

### Available Tool Categories

- **📊 Datapoints** - Read, write, and create datapoints and types
- **🔗 OPC UA** - Connect to OPC UA servers and browse address spaces
- **📡 MQTT** - Connect to MQTT brokers and map topics to datapoints
- **📈 Dashboards & Widgets** - Create and manage visualization dashboards
- **🚨 Alarms** - Configure alarm thresholds and notifications
- **📁 Archives** - Query and configure historical data storage
- **⚙️ Manager Control** - Start, stop, and manage WinCC OA processes (Pmon)
- **🔧 Common Config** - Set descriptions, aliases, formats, and units
- **✓ PV Range Validation** - Define min/max value ranges
- **🎨 Icons** - Create custom SVG icons and browse 1,400+ built-in Siemens IX icons

See **[🔧 TOOLS.md](docs/TOOLS.md)** for complete tool documentation.  

## Support

- **Repository:** [GitHub](https://github.com/winccoa/winccoa-ae-js-mcpserver)
- **Issues:** [Report Bug](https://github.com/winccoa/winccoa-ae-js-mcpserver/issues) (not vulnerabilities: see [SECURITY.md](SECURITY.md))
- **WinCC OA Docs:** [Official Documentation](https://www.winccoa.com/product-information/documentation.html)

## License

ISC - See LICENSE.md for details.
