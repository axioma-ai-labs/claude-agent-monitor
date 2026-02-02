# Claude Code Agent Monitor

Real-time monitoring dashboard for Claude Code background agents (tasks). Watches the `/tmp/claude/` directory for task output files and displays their status in a brutalist/terminal-style web interface.

## Features

- Real-time task monitoring via WebSocket
- Brutalist/terminal aesthetic design
- Task status tracking (running, completed, error)
- Tool call history visualization
- Output preview with copy functionality
- Auto-reconnecting WebSocket client
- Filter tasks by status
- Statistics bar with live counts

## Architecture

```
Server (Node.js):
  - Watches /tmp/claude/**/tasks/*.output recursively
  - Parses output files to extract task metadata
  - Serves static HTML/CSS/JS
  - WebSocket server for real-time updates

Browser:
  - WebSocket connection with auto-reconnect
  - Real-time task list updates
  - Expandable task detail panel
  - Terminal-style UI
```

## Prerequisites

- Node.js >= 18.0.0
- npm or pnpm

## Installation

```bash
cd ~/Working/claude-agent-monitor
npm install
```

## Running the Monitor

### Quick Start (with Remote Access)

```bash
# Start server + Cloudflare tunnel together
./bin/serve

# Or use the alias (after sourcing ~/.zshrc)
monitor-serve
```

This auto-detects if you have a tunnel configured and enables remote access automatically.

### Local Only

```bash
./bin/serve --local
# or
monitor-local
```

### Background Server (nohup mode)

```bash
./bin/monitor start    # Start in background
./bin/monitor stop     # Stop
./bin/monitor status   # Check status
./bin/monitor logs     # Tail logs
```

Then open http://localhost:3456 in your browser.

**Note:** This mode uses `nohup` and may not survive macOS screen lock. For persistent background operation, use the launchd daemon mode below.

### Persistent Daemon Mode (Survives Screen Lock)

For scenarios where you need the monitor to keep running when your Mac is locked (e.g., monitoring remote agents), use the launchd daemon mode.

**Why use daemon mode?**
- Survives macOS screen lock (nohup processes get killed during sleep)
- Auto-restarts on crash or failure
- Proper macOS service integration via launchd
- Optional auto-start at login

**Initial Setup:**

```bash
# 1. Copy the example daemon script
cp examples/daemon.sh bin/daemon
chmod +x bin/daemon

# 2. Generate your personalized launchd plist files
./bin/daemon generate

# 3. Install as launchd service
./bin/daemon install

# 4. Start the daemon
./bin/daemon start

# 5. Check status
./bin/daemon status
```

The `generate` command creates plist files in `launchd/` with your username and paths automatically filled in.

**Daemon Commands:**
```bash
./bin/daemon generate     # Generate launchd plist files from examples
./bin/daemon install      # Install as launchd service
./bin/daemon uninstall    # Remove the service
./bin/daemon start        # Start the daemon
./bin/daemon stop         # Stop the daemon
./bin/daemon restart      # Restart the daemon
./bin/daemon status       # Check daemon status
./bin/daemon logs         # Tail log files
./bin/daemon autostart    # Enable auto-start at login
./bin/daemon noautostart  # Disable auto-start at login
```

**Shell Alias (Recommended):**

Add this to your `~/.zshrc` or `~/.bashrc` for quick access:

```bash
# Claude Agent Monitor
alias claude-monitor="/path/to/claude-agent-monitor/bin/daemon"
```

Then reload your shell (`source ~/.zshrc`) and use:

```bash
claude-monitor start      # Start the monitor
claude-monitor stop       # Stop the monitor
claude-monitor status     # Check status
claude-monitor logs       # Tail logs
```

## Configuration

The server watches `/tmp/claude/` by default. You can modify the following environment variables:

- `PORT` - Server port (default: 3456)

## File Structure

```
claude-agent-monitor/
|-- server.js         # Node.js server with file watching + WebSocket
|-- package.json      # Dependencies (ws, chokidar)
|-- public/
|   |-- index.html    # Main HTML structure
|   |-- styles.css    # Brutalist/terminal styles
|   |-- app.js        # Client-side JavaScript
|-- bin/
|   |-- serve         # Start server (with optional tunnel)
|   |-- monitor       # Background server control (nohup mode)
|   |-- tunnel        # Remote access tunnel management
|   |-- daemon        # Launchd daemon control (user-generated)
|-- examples/
|   |-- daemon.sh                           # Template daemon control script
|   |-- com.user.claude-monitor-server.plist  # Template server plist
|   |-- com.user.claude-monitor-tunnel.plist  # Template tunnel plist
|-- launchd/          # User-generated plist files (gitignored)
|-- README.md         # This file
```

## Task File Format

The monitor parses `.output` files from Claude Code background tasks. Each line may contain tool calls in the format:

```
[Tool: ToolName] {"arg": "value", "description": "What this does"}
```

The monitor extracts:
- Task ID (from filename)
- Working directory
- Tool call history
- Status (inferred from content and file age)
- Timing information

## UI Components

### Header
- Title with blinking cursor prompt
- Connection status indicator
- Last update timestamp

### Stats Bar
- Total tasks
- Running count (yellow)
- Completed count (green)
- Error count (red)

### Task List
- Filterable by status
- Click to select and view details
- Status indicator with color coding
- Running tasks show pulsing indicator

### Task Detail Panel
- Full task metadata
- Tool call history
- Output preview
- Copy functionality

## Development

The application uses vanilla HTML, CSS, and JavaScript with no build step required. Simply edit the files in `public/` and refresh the browser.

### Server Dependencies

- `ws` - WebSocket server
- `chokidar` - File system watcher

## Troubleshooting

### No tasks showing

1. Ensure Claude Code background agents are running
2. Check that `/tmp/claude/` directory exists
3. Check server console for file watcher messages

### WebSocket disconnecting

The client automatically attempts to reconnect up to 10 times with 3-second delays between attempts.

### Tasks not updating

1. Check server console for file change events
2. Verify WebSocket connection status in UI
3. Try refreshing the page

## Remote Access

Access the dashboard from your phone or other devices while away from your computer.

### Quick Start

```bash
# Auto-detect and start best available tunnel
./bin/tunnel
```

### Option 1: Cloudflare Tunnel (Recommended)

Free, no rate limits, persistent subdomain on your own domain.

**Setup (one-time):**

```bash
# 1. Install cloudflared
brew install cloudflare/cloudflare/cloudflared

# 2. Authenticate with Cloudflare
cloudflared tunnel login

# 3. Setup persistent tunnel with your subdomain
./bin/tunnel setup
# Follow prompts to set tunnel name, subdomain, and domain
# Example: monitor.yourdomain.com
```

**Usage:**

```bash
# Start the tunnel
./bin/tunnel cloudflare

# Or just use auto-detect
./bin/tunnel
```

Your dashboard will be at `https://monitor.yourdomain.com` (or whatever subdomain you chose).

### Option 2: Tailscale

Free VPN mesh network. Secure, private access without exposing to public internet.

**Setup:**

1. Install Tailscale on your Mac: https://tailscale.com/download
2. Install Tailscale on your phone
3. Log in to same account on both devices

**Usage:**

```bash
# Check Tailscale IP
./bin/tunnel tailscale

# Access from phone via Tailscale IP
# Example: http://100.x.x.x:3456
```

### Option 3: LocalTunnel

Open source alternative, temporary URLs.

```bash
# Start LocalTunnel
./bin/tunnel localtunnel

# Or with npx directly
npx localtunnel --port 3456
```

### Tunnel Commands

```bash
./bin/tunnel              # Auto-detect best tunnel
./bin/tunnel cloudflare   # Start Cloudflare tunnel
./bin/tunnel tailscale    # Show Tailscale info
./bin/tunnel localtunnel  # Start LocalTunnel
./bin/tunnel setup        # Interactive Cloudflare setup
./bin/tunnel status       # Show available providers
./bin/tunnel stop         # Stop background tunnel
./bin/tunnel help         # Show all options
```

### Security Considerations

- **Cloudflare Tunnel**: Traffic encrypted, protected by Cloudflare. Consider adding [Access policies](https://developers.cloudflare.com/cloudflare-one/policies/access/) for authentication.
- **Tailscale**: Private VPN, not exposed to public internet. Most secure option.
- **LocalTunnel**: Public URL, no auth by default. Only use for temporary access.

For production use, consider adding authentication:
- Cloudflare Access (SSO/email verification)
- HTTP Basic Auth (add to server.js)
- Tailscale (inherently private)

## License

MIT
