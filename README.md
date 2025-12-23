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

```bash
npm start
```

Then open http://localhost:3456 in your browser.

## Configuration

The server watches `/tmp/claude/` by default. You can modify the following environment variables:

- `PORT` - Server port (default: 3456)

## File Structure

```
agent-monitor/
|-- server.js         # Node.js server with file watching + WebSocket
|-- package.json      # Dependencies (ws, chokidar)
|-- public/
|   |-- index.html    # Main HTML structure
|   |-- styles.css    # Brutalist/terminal styles
|   |-- app.js        # Client-side JavaScript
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

## License

MIT
