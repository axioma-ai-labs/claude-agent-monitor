/**
 * Claude Code Agent Monitor Server
 *
 * Watches /tmp/claude/ directory for task output files and broadcasts
 * updates to connected WebSocket clients in real-time.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const chokidar = require('chokidar');

// Configuration
const PORT = process.env.PORT || 3456;
const CLAUDE_TMP_DIR = '/tmp/claude';
const PUBLIC_DIR = path.join(__dirname, 'public');

// Store for tasks
const tasks = new Map();

// MIME types for static files
const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Parse a task output file and extract metadata
 */
function parseTaskFile(filePath) {
  try {
    const stats = fs.statSync(filePath);
    const content = fs.readFileSync(filePath, 'utf-8');
    const fileName = path.basename(filePath);
    const taskId = fileName.replace('.output', '');

    // Extract directory name (working directory identifier)
    const dirParts = path.dirname(filePath).split('/');
    const workingDirIdx = dirParts.findIndex(p => p.startsWith('-Users-'));
    const workingDir = workingDirIdx >= 0 ? dirParts[workingDirIdx] : 'unknown';

    // Parse content to extract tool calls
    const lines = content.split('\n').filter(l => l.trim());
    const toolCalls = [];
    let description = '';
    let status = 'running';
    let errorCount = 0;

    for (const line of lines) {
      // Try to parse tool call JSON
      const toolMatch = line.match(/\[Tool: (\w+)\] ({.+})/);
      if (toolMatch) {
        const toolName = toolMatch[1];
        try {
          const toolArgs = JSON.parse(toolMatch[2]);
          toolCalls.push({
            tool: toolName,
            args: toolArgs,
            description: toolArgs.description || '',
          });

          // Use first description as task description
          if (!description && toolArgs.description) {
            description = toolArgs.description;
          }
        } catch (e) {
          toolCalls.push({ tool: toolName, args: {}, description: '' });
        }
      }

      // Check for error indicators
      if (line.toLowerCase().includes('error') || line.toLowerCase().includes('failed')) {
        errorCount++;
      }

      // Check for completion indicators
      if (line.includes('completed') || line.includes('success')) {
        status = 'completed';
      }
    }

    // Determine status based on file age and content
    const fileAge = Date.now() - stats.mtime.getTime();
    const isRecent = fileAge < 60000; // Updated in last minute

    if (errorCount > 0 && !isRecent) {
      status = 'error';
    } else if (!isRecent && status !== 'completed') {
      status = 'completed'; // Assume completed if not recently updated
    } else if (isRecent) {
      status = 'running';
    }

    // Generate summary from tool calls
    const summary = toolCalls.length > 0
      ? `${toolCalls.length} tool calls`
      : 'No tool calls recorded';

    return {
      id: taskId,
      path: filePath,
      workingDir: workingDir.replace(/-/g, '/').replace(/^\//, ''),
      description: description || `Task ${taskId}`,
      summary,
      status,
      toolCalls: toolCalls.slice(-20), // Last 20 tool calls
      toolCount: toolCalls.length,
      errorCount,
      startTime: stats.birthtime.toISOString(),
      lastUpdate: stats.mtime.toISOString(),
      duration: Math.round((stats.mtime - stats.birthtime) / 1000),
      size: stats.size,
      contentPreview: content.slice(0, 2000),
    };
  } catch (error) {
    console.error(`Error parsing task file ${filePath}:`, error.message);
    return null;
  }
}

/**
 * Scan existing task files
 */
function scanExistingTasks() {
  if (!fs.existsSync(CLAUDE_TMP_DIR)) {
    console.log(`Claude temp directory not found: ${CLAUDE_TMP_DIR}`);
    return;
  }

  const findOutputFiles = (dir) => {
    const files = [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...findOutputFiles(fullPath));
        } else if (entry.name.endsWith('.output')) {
          files.push(fullPath);
        }
      }
    } catch (e) {
      // Ignore permission errors
    }
    return files;
  };

  const outputFiles = findOutputFiles(CLAUDE_TMP_DIR);
  console.log(`Found ${outputFiles.length} existing task files`);

  for (const filePath of outputFiles) {
    const task = parseTaskFile(filePath);
    if (task) {
      tasks.set(task.id, task);
    }
  }
}

/**
 * Create HTTP server for static files
 */
const server = http.createServer((req, res) => {
  // Handle API endpoint for initial task list
  if (req.url === '/api/tasks') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      tasks: Array.from(tasks.values()),
      stats: getStats(),
    }));
    return;
  }

  // Serve static files
  let filePath = path.join(PUBLIC_DIR, req.url === '/' ? 'index.html' : req.url);
  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Server Error');
      }
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    }
  });
});

/**
 * Create WebSocket server
 */
const wss = new WebSocketServer({ server });

function getStats() {
  const taskArray = Array.from(tasks.values());
  return {
    total: taskArray.length,
    running: taskArray.filter(t => t.status === 'running').length,
    completed: taskArray.filter(t => t.status === 'completed').length,
    error: taskArray.filter(t => t.status === 'error').length,
  };
}

function broadcast(message) {
  const data = JSON.stringify(message);
  wss.clients.forEach(client => {
    if (client.readyState === 1) { // OPEN
      client.send(data);
    }
  });
}

wss.on('connection', (ws) => {
  console.log('Client connected');

  // Send initial state
  ws.send(JSON.stringify({
    type: 'init',
    tasks: Array.from(tasks.values()),
    stats: getStats(),
  }));

  ws.on('close', () => {
    console.log('Client disconnected');
  });

  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data);
      if (message.type === 'get_task') {
        const task = tasks.get(message.taskId);
        if (task) {
          // Read full content for detail view
          try {
            const fullContent = fs.readFileSync(task.path, 'utf-8');
            ws.send(JSON.stringify({
              type: 'task_detail',
              task: { ...task, fullContent },
            }));
          } catch (e) {
            ws.send(JSON.stringify({
              type: 'task_detail',
              task: task,
            }));
          }
        }
      }
    } catch (e) {
      console.error('Error processing message:', e);
    }
  });
});

/**
 * Set up file watcher
 */
function setupWatcher() {
  if (!fs.existsSync(CLAUDE_TMP_DIR)) {
    console.log(`Waiting for ${CLAUDE_TMP_DIR} to exist...`);
    // Check periodically for directory creation
    const checkInterval = setInterval(() => {
      if (fs.existsSync(CLAUDE_TMP_DIR)) {
        clearInterval(checkInterval);
        initWatcher();
      }
    }, 5000);
    return;
  }

  initWatcher();
}

function initWatcher() {
  const watcher = chokidar.watch(`${CLAUDE_TMP_DIR}/**/tasks/*.output`, {
    persistent: true,
    ignoreInitial: false,
    followSymlinks: false,
    awaitWriteFinish: {
      stabilityThreshold: 500,
      pollInterval: 100,
    },
  });

  watcher.on('add', (filePath) => {
    console.log(`New task file: ${filePath}`);
    const task = parseTaskFile(filePath);
    if (task) {
      tasks.set(task.id, task);
      broadcast({
        type: 'task_added',
        task,
        stats: getStats(),
      });
    }
  });

  watcher.on('change', (filePath) => {
    console.log(`Task file updated: ${filePath}`);
    const task = parseTaskFile(filePath);
    if (task) {
      tasks.set(task.id, task);
      broadcast({
        type: 'task_updated',
        task,
        stats: getStats(),
      });
    }
  });

  watcher.on('unlink', (filePath) => {
    const fileName = path.basename(filePath);
    const taskId = fileName.replace('.output', '');
    console.log(`Task file removed: ${taskId}`);
    tasks.delete(taskId);
    broadcast({
      type: 'task_removed',
      taskId,
      stats: getStats(),
    });
  });

  watcher.on('error', (error) => {
    console.error('Watcher error:', error);
  });

  console.log(`Watching ${CLAUDE_TMP_DIR} for task files...`);
}

// Start server
server.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════════════╗
║                                                          ║
║   CLAUDE CODE AGENT MONITOR                              ║
║                                                          ║
║   Server running at http://localhost:${PORT}               ║
║   Watching: ${CLAUDE_TMP_DIR.padEnd(38)}    ║
║                                                          ║
╚══════════════════════════════════════════════════════════╝
`);

  scanExistingTasks();
  setupWatcher();
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  wss.close();
  server.close();
  process.exit(0);
});
