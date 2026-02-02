# Claude Code Instructions for claude-agent-monitor

This is a real-time monitoring dashboard for Claude Code background agents.

## Quick Reference

### Starting/Stopping the Monitor

Use the daemon control script:

```bash
./bin/daemon start        # Start the monitor server + tunnel
./bin/daemon stop         # Stop all services
./bin/daemon status       # Check if running
./bin/daemon restart      # Restart services
./bin/daemon logs         # Tail log files
```

If the user has the shell alias configured:

```bash
claude-monitor start
claude-monitor stop
claude-monitor status
```

### Auto-start Configuration

```bash
./bin/daemon autostart    # Enable auto-start at login
./bin/daemon noautostart  # Disable auto-start at login
```

### Log Files

- Server logs: `.monitor.log`
- Tunnel logs: `.tunnel.log`

### Key Files

- `server.js` - Main Node.js server with WebSocket and file watching
- `bin/daemon` - Launchd service control script
- `bin/serve` - Quick start script (foreground mode)
- `public/` - Frontend HTML/CSS/JS

### Architecture

1. Server watches `/tmp/claude/**/tasks/*.output` for background agent output files
2. Parses task metadata and tool calls from output files
3. Serves web UI on port 3456
4. WebSocket pushes real-time updates to connected browsers
5. Optional Cloudflare tunnel for remote access

### Common Tasks

**User wants to check monitor status:**
```bash
./bin/daemon status
```

**User wants to view logs:**
```bash
./bin/daemon logs
# Or directly:
tail -f .monitor.log .tunnel.log
```

**User wants to access remotely:**
The tunnel (if configured) exposes the dashboard via Cloudflare. Check `.tunnel/cloudflare.env` for the configured tunnel name.

**User reports monitor not working:**
1. Check status: `./bin/daemon status`
2. Check logs: `./bin/daemon logs`
3. Restart: `./bin/daemon restart`
4. Verify `/tmp/claude/` directory exists and has task files
