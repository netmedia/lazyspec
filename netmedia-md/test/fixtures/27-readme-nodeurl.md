# nodeurl

Portable HTTPS `.localhost` domains for local apps. Give any local application an HTTPS domain with a self-signed certificate in one command. No npm install. No sudo. No CA setup required.

```bash
nodeurl https://myapp.localhost
```

That's it. Interactive setup asks for your app's port once, then you get `https://myapp.localhost:7443` with a self-signed cert and automatic proxy.

---

## Install / Update / Uninstall

**Install:**
```bash
bash install.sh
```

**Update** (re-deploy CLI, refresh config directories):
```bash
bash update.sh
```

**Uninstall** (stop daemon, remove CLI, generate cleanup script):
```bash
bash uninstall.sh
```

---

## Quick Start

**1. Add a site (interactive)**

```bash
nodeurl https://myapp.localhost
```

You will be prompted for:
- Target port (e.g., `3000` — what port your app listens on)
- Optional app start command (e.g., `npm run dev`)

**2. Add the /etc/hosts entry (for Safari only)**

`.localhost` auto-resolves in Chrome and Firefox — no `/etc/hosts` entry needed. For Safari:

```bash
nodeurl hosts-script myapp.localhost | sudo bash
```

This adds `127.0.0.1 myapp.localhost` to your `/etc/hosts`.

**3. Start the proxy**

```bash
nodeurl start myapp.localhost
```

**4. Open in browser**

Navigate to `https://myapp.localhost:7443`

Accept the self-signed certificate warning once. The cert is stored at `~/.config/nodeurl/certs/myapp.localhost.crt`.

---

## CLI Reference

| Command | Description |
|---------|-------------|
| `nodeurl https://myapp.localhost` | Add or update a site. Interactive on first run. |
| `nodeurl start myapp.localhost` | Start HTTPS proxy for a site |
| `nodeurl stop myapp.localhost` | Stop HTTPS proxy for a site |
| `nodeurl restart myapp.localhost` | Restart proxy (picks up config changes) |
| `nodeurl remove myapp.localhost` | Remove site, cert, and LaunchAgent |
| `nodeurl list` | List all configured sites and their status |
| `nodeurl status` | Show daemon status and active proxy count |
| `nodeurl hosts-script [domain]` | Print the /etc/hosts entry (pipe to `sudo bash`) |
| `nodeurl cert myapp.localhost` | Show certificate path and expiry date |
| `nodeurl logs myapp.localhost` | Tail the proxy log for a site |
| `nodeurl --help` | Usage summary |
| `nodeurl --version` | Version number |

---

## How It Works

### Discovery

When you run `nodeurl https://myapp.localhost`, the tool checks for an existing site config at `~/.config/nodeurl/sites/myapp.localhost.json`. If none exists, interactive setup asks for:
- The target port your app listens on (e.g., `3000`)
- An optional command to start your app (e.g., `npm run dev` or `python -m http.server 8000`)

The config is saved for future runs.

### Port → Certificate

A self-signed TLS certificate is generated using `openssl` (via subprocess, no shell interpolation). The cert covers the domain as both CN (Common Name) and SAN (Subject Alternative Name), with 825-day validity (matches browser limits for manual trust).

```
~/.config/nodeurl/certs/myapp.localhost.crt   (public cert, mode 644)
~/.config/nodeurl/certs/myapp.localhost.key   (private key, mode 600)
```

### Proxy

An HTTPS server starts on port 7443 using the generated cert. Incoming HTTPS requests are forwarded to `localhost:<targetPort>` over plain HTTP. The `Host` header is rewritten to `localhost`; no other request mutation occurs.

```
Browser request:     https://myapp.localhost:7443/api/users
                     ↓
HTTPS proxy:         Accepts TLS connection, decrypts
                     ↓
Rewrite Host:        Host: localhost (was myapp.localhost)
                     ↓
Forward to app:      http://localhost:3000/api/users
```

### LaunchAgent (Boot Persistence)

If you set `boot: true` on a site, a LaunchAgent plist is written to `~/Library/LaunchAgents/com.local.nodeurl.myapp.localhost.plist` and loaded via `launchctl`. The proxy restarts automatically on login.

```
User logs in → launchd loads com.local.nodeurl.myapp.localhost.plist
           → proxy starts for myapp.localhost
           → available immediately at https://myapp.localhost:7443
```

---

## Configuration

### Site Config — `~/.config/nodeurl/sites/<domain>.json`

Each registered domain gets a JSON file:

```json
{
  "domain": "myapp.localhost",
  "targetPort": 3000,
  "appCommand": "npm run dev",
  "proxyPort": 7443,
  "boot": false,
  "createdAt": "2025-01-01T00:00:00Z",
  "updatedAt": "2025-01-01T00:00:00Z"
}
```

- `domain` — the `.localhost` domain (e.g., `myapp.localhost`)
- `targetPort` — what port your local app listens on
- `appCommand` — optional command to start your app (only read from config, never from CLI)
- `proxyPort` — always 7443 (HTTPS proxy port)
- `boot` — if true, proxy starts on login via LaunchAgent
- `createdAt`, `updatedAt` — timestamps for auditing

### Project-Local Config — `.nodeurl.json`

Place this in your project root to override the app start command:

```json
{
  "appCommand": "npm run dev",
  "targetPort": 3000
}
```

nodeurl checks the current working directory for `.nodeurl.json` first and merges it with the global site config. CLI arguments never override app commands — only config files do.

### Routes File — `~/.config/nodeurl/routes.json`

Tracks active proxies:

```json
{
  "myapp.localhost": { "port": 7443, "pid": 12345 },
  "api.localhost": { "port": 7444, "pid": 12346 }
}
```

---

## Security Model

### What nodeurl does

- Generates a self-signed TLS certificate per domain using your system `openssl`
- Runs an HTTPS proxy on port 7443 (user-space, no root required)
- Stores certs and configs in `~/.config/nodeurl/` with restrictive permissions (700/600)
- Optionally installs a per-user LaunchAgent (no system-wide changes)
- Generates a shell script for `/etc/hosts` changes — you review and run it, not nodeurl

### What nodeurl does not do

- Does not write to `/etc/hosts` — you run the generated script with `sudo`
- Does not add certs to your Keychain or system trust store — you accept in the browser once
- Does not require or request root/sudo at any point
- Does not make outbound network connections — all traffic is strictly `127.0.0.1` to `127.0.0.1`
- Does not log request bodies, auth headers, or cookies
- Does not auto-start your app — you confirm the app command interactively first

### Self-Signed Certificate Trust

Your browser will show a security warning the first time you visit an HTTPS `.localhost` domain. This is expected — the cert is self-signed, not issued by a Certificate Authority. You accept it once per browser profile. There is no system-wide trust change.

If you want the warning to go away permanently, you can manually add the cert to your macOS Keychain:

```bash
# Show cert details
nodeurl cert myapp.localhost

# Add to Keychain (requires password prompt, not sudo)
security add-trusted-cert -d -r trustRoot \
  -k ~/Library/Keychains/login.keychain-db \
  ~/.config/nodeurl/certs/myapp.localhost.crt
```

nodeurl does not do this automatically.

---

## /etc/hosts Setup (Safari only)

`.localhost` auto-resolves in Chrome and Firefox via RFC 6761. Safari requires a manual `/etc/hosts` entry. This is a one-time step per domain.

### Generate and apply the entry

```bash
# Preview what will be added
nodeurl hosts-script myapp.localhost

# Apply it (requires sudo password)
nodeurl hosts-script myapp.localhost | sudo bash
```

### Manual alternative

```bash
echo "127.0.0.1 myapp.localhost" | sudo tee -a /etc/hosts
```

### Verify resolution

```bash
ping -c 1 myapp.localhost
# should show 127.0.0.1
```

### Remove on uninstall

```bash
sudo bash ~/.config/nodeurl/cleanup-hosts.sh
```

The cleanup script is generated by `uninstall.sh` and removes all nodeurl-managed entries from `/etc/hosts`. (Safari users only)

---

## Testing

If nodeurl includes a `test.sh` script, run it to verify all functionality:

```bash
bash test.sh
```

This script tests:
- CLI argument parsing
- Site configuration (create, read, update)
- Certificate generation
- Proxy startup and shutdown
- Port allocation
- Routes tracking
- LaunchAgent management

---

## Verification

Health check the installation with `verify.sh`:

```bash
bash verify.sh
```

This checks:
- Node.js version (≥15 required)
- OpenSSL available
- CLI executable at `~/.local/bin/nodeurl`
- Config directories exist with correct permissions
- nodeurl.js and all shell scripts have valid syntax
- Registered sites count
- Active routes (running proxies)
- Certificates present and not expired
- Daemon status
- setup-hosts.sh exists (if sites configured)

Exit code is the number of failures encountered.

---

## Boot / LaunchAgent

Boot persistence is optional and per-site.

### Enable boot for a site

```bash
nodeurl start myapp.localhost --boot
```

This creates `~/Library/LaunchAgents/com.local.nodeurl.myapp.localhost.plist` and loads it. The proxy starts automatically on next login.

### View LaunchAgent status

```bash
launchctl list com.local.nodeurl.myapp.localhost
```

### Disable boot for a site

```bash
nodeurl stop myapp.localhost --no-boot
```

This unloads the LaunchAgent and removes the plist, but keeps the site config.

### Manual control

```bash
# Unload all nodeurl LaunchAgents
launchctl bootout "gui/$(id -u)/com.local.nodeurl.myapp.localhost"

# Reload
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.local.nodeurl.myapp.localhost.plist
```

---

## Troubleshooting

**Port 7443 already in use:**
```bash
lsof -i :7443
```

**Cert issues:**
```bash
openssl x509 -in ~/.config/nodeurl/certs/myapp.localhost.crt -text -noout
```

**Daemon not starting:**
```bash
tail -f ~/.config/nodeurl/logs/daemon.log
```

**Check proxy logs for a site:**
```bash
nodeurl logs myapp.localhost
```

---

## Architecture

- **nodeurl.js** — Core: CLI parsing, proxy engine, cert generation, config management, daemon lifecycle
- **install.sh** — Deploy CLI wrapper, create config directories
- **uninstall.sh** — Stop daemon, remove LaunchAgents, generate cleanup script
- **update.sh** — Re-deploy CLI, refresh config directories
- **verify.sh** — Health checks
- **test.sh** — Unit and integration tests (if present)

Runtime files live in `~/.config/nodeurl/`:
- `sites/` — Per-site JSON configs
- `certs/` — Self-signed TLS certs + keys
- `logs/` — Proxy and daemon logs
- `routes.json` — Active proxy tracking
- `daemon.pid` — Running daemon PID
- `cleanup-hosts.sh` — Generated cleanup script
