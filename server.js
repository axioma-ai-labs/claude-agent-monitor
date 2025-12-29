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
const { execSync } = require('child_process');

// Configuration
const PORT = process.env.PORT || 3456;
const CLAUDE_TMP_DIR = '/tmp/claude';
const GREG_LEDGER_FILE = '/tmp/greg-agent-ledger.jsonl';
const PUBLIC_DIR = path.join(__dirname, 'public');

// Store for tasks
const tasks = new Map();

// Store for Greg features (grouped by feature_id)
const features = new Map();

// Store for Greg phases (individual phase records)
const phases = new Map();

// Track which task files we've already parsed for Greg data
const parsedGregTasks = new Set();

// Cache for Claude process PIDs (refresh periodically)
let claudeProcessCache = {
  pids: new Set(),
  lastUpdate: 0,
  ttl: 5000, // Refresh every 5 seconds
};

/**
 * Get list of running Claude process PIDs
 * Uses process table to find active claude processes
 */
function getRunningClaudePids() {
  const now = Date.now();

  // Return cached result if still valid
  if (now - claudeProcessCache.lastUpdate < claudeProcessCache.ttl) {
    return claudeProcessCache.pids;
  }

  try {
    // Find all claude-related processes
    // Look for: 'claude' binary, node running claude-code CLI
    const output = execSync(
      "ps aux | grep -E 'claude|@anthropic-ai/claude-code' | grep -v grep | awk '{print $2}'",
      { encoding: 'utf-8', timeout: 5000 }
    );

    const pids = new Set(
      output.trim().split('\n').filter(p => p).map(p => parseInt(p, 10))
    );

    claudeProcessCache.pids = pids;
    claudeProcessCache.lastUpdate = now;

    return pids;
  } catch (e) {
    // On error, return empty set (assume nothing running)
    return new Set();
  }
}

/**
 * Check if any Claude process is actively running
 */
function hasActiveClaudeProcesses() {
  const pids = getRunningClaudePids();
  return pids.size > 0;
}

/**
 * Detect task completion from file content
 * Returns: 'completed' | 'error' | 'running' | 'unknown'
 */
function detectTaskStatusFromContent(content) {
  if (!content) return 'unknown';

  // Check for Greg phase completion markers (most reliable)
  if (content.includes('[GREG_PHASE_OUTPUT]') && content.includes('[/GREG_PHASE_OUTPUT]')) {
    // Parse the status from the Greg output
    const statusMatch = content.match(/\[GREG_PHASE_OUTPUT\][\s\S]*?status:\s*(completed|failed|needs_retry)[\s\S]*?\[\/GREG_PHASE_OUTPUT\]/);
    if (statusMatch) {
      const status = statusMatch[1];
      if (status === 'completed') return 'completed';
      if (status === 'failed') return 'error';
      if (status === 'needs_retry') return 'running'; // Still in progress
    }
    return 'completed'; // Has Greg output block = task finished
  }

  // Check for explicit completion markers
  const completionMarkers = [
    '--- RESULT ---',
    'Task completed successfully',
    'Successfully completed',
    '✓ Done',
    'Finished processing',
  ];

  const errorMarkers = [
    'Task failed',
    'Fatal error',
    'Unrecoverable error',
    'CRITICAL ERROR',
  ];

  // Check last portion of content for markers
  const lastPortion = content.slice(-5000);

  for (const marker of errorMarkers) {
    if (lastPortion.includes(marker)) {
      return 'error';
    }
  }

  for (const marker of completionMarkers) {
    if (lastPortion.includes(marker)) {
      return 'completed';
    }
  }

  return 'unknown';
}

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
 * Parse GREG_PHASE_OUTPUT block from task file content
 * Returns parsed data or null if not a Greg task
 */
function parseGregPhaseFromContent(content, taskId) {
  try {
    // Look for [GREG_PHASE_OUTPUT]...[/GREG_PHASE_OUTPUT] block
    const match = content.match(/\[GREG_PHASE_OUTPUT\]([\s\S]*?)\[\/GREG_PHASE_OUTPUT\]/);
    if (!match) return null;

    const block = match[1];

    // Parse YAML-like fields from the block
    const parseField = (field) => {
      const regex = new RegExp(`^${field}:\\s*(.*)$`, 'm');
      const m = block.match(regex);
      return m ? m[1].trim() : null;
    };

    // Parse nested data fields (simplified)
    const parseNestedField = (parentField, childField) => {
      const parentMatch = block.match(new RegExp(`^${parentField}:[\\s\\S]*?^\\s{2}${childField}:\\s*(.*)$`, 'm'));
      return parentMatch ? parentMatch[1].trim() : null;
    };

    const phaseId = parseField('phase_id');
    const featureId = parseField('feature_id');
    const mode = parseField('mode');
    const status = parseField('status');
    const nextPhase = parseField('next_phase');
    const error = parseField('error');

    // Try to get summary from results
    const summaryMatch = block.match(/results:[\s\S]*?summary:\s*"([^"]+)"/);
    const summary = summaryMatch ? summaryMatch[1] : null;

    return {
      phase_id: phaseId || `task_${taskId}`,
      feature_id: featureId,
      mode: mode || 'unknown',
      status: status || 'unknown',
      next_phase: nextPhase || 'none',
      error: error === 'null' ? null : error,
      summary: summary,
      agent_id: taskId,
      timestamp: new Date().toISOString(),
      source: 'task_file', // Mark as parsed from task file vs ledger
    };
  } catch (e) {
    console.error('Error parsing GREG_PHASE_OUTPUT:', e.message);
    return null;
  }
}

/**
 * Scan all task output files for Greg phase data
 * This is a fallback when ledger file is not populated
 */
function scanTaskFilesForGregData() {
  if (!fs.existsSync(CLAUDE_TMP_DIR)) {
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
  let newGregTasksFound = 0;

  for (const filePath of outputFiles) {
    const taskId = path.basename(filePath, '.output');

    // Skip if already parsed
    if (parsedGregTasks.has(taskId)) {
      continue;
    }

    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const gregData = parseGregPhaseFromContent(content, taskId);

      if (gregData && gregData.feature_id) {
        parsedGregTasks.add(taskId);
        newGregTasksFound++;

        // Add file stats
        const stats = fs.statSync(filePath);
        gregData.timestamp = stats.mtime.toISOString();

        // Store phase
        const phaseId = gregData.phase_id;
        if (!phases.has(phaseId)) {
          phases.set(phaseId, {
            ...gregData,
            id: phaseId,
          });
        }

        // Update feature
        const featureId = gregData.feature_id;
        if (!features.has(featureId)) {
          features.set(featureId, {
            id: featureId,
            phases: [],
            status: 'running',
            currentPhase: null,
            retryCount: 0,
            startTime: gregData.timestamp,
            lastUpdate: gregData.timestamp,
          });
        }

        const feature = features.get(featureId);

        // Check if this phase already exists in feature
        const existingPhaseIdx = feature.phases.findIndex(p => p.phase_id === phaseId || p.agent_id === taskId);
        if (existingPhaseIdx === -1) {
          feature.phases.push(gregData);
        } else {
          feature.phases[existingPhaseIdx] = gregData;
        }

        feature.lastUpdate = gregData.timestamp;
        feature.currentPhase = gregData.phase_id;

        // Update feature status based on latest phase
        if (gregData.status === 'completed' && gregData.next_phase === 'none') {
          feature.status = 'completed';
        } else if (gregData.status === 'failed') {
          feature.status = 'failed';
        } else if (gregData.status === 'needs_retry') {
          feature.status = 'retrying';
          feature.retryCount = (feature.retryCount || 0) + 1;
        } else {
          feature.status = 'running';
        }

        // Determine phase type
        if (gregData.phase_id) {
          if (gregData.phase_id.startsWith('plan_')) feature.lastPhaseType = 'plan';
          else if (gregData.phase_id.startsWith('implement_')) feature.lastPhaseType = 'implement';
          else if (gregData.phase_id.startsWith('validate_')) feature.lastPhaseType = 'validate';
          else if (gregData.phase_id.startsWith('complete_')) feature.lastPhaseType = 'complete';
          else if (gregData.phase_id.startsWith('simple_')) feature.lastPhaseType = 'simple';
        }
      }
    } catch (e) {
      // Ignore read errors
    }
  }

  if (newGregTasksFound > 0) {
    console.log(`Found ${newGregTasksFound} new Greg tasks from output files`);
  }
}

/**
 * Parse the Greg ledger file and update features/phases
 * Also scans task output files as a fallback source
 */
function parseGregLedger() {
  // If ledger doesn't exist, still scan task files
  if (!fs.existsSync(GREG_LEDGER_FILE)) {
    console.log('Greg ledger file not found, scanning task files for Greg data...');
    scanTaskFilesForGregData();
    return;
  }

  try {
    const content = fs.readFileSync(GREG_LEDGER_FILE, 'utf-8');
    const lines = content.trim().split('\n').filter(l => l.trim());

    // Clear existing data
    phases.clear();
    features.clear();

    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        const phaseId = entry.phase_id || entry.agent_id;

        // Store phase
        phases.set(phaseId, {
          ...entry,
          id: phaseId,
        });

        // Group by feature
        const featureId = entry.feature_id;
        if (featureId) {
          if (!features.has(featureId)) {
            features.set(featureId, {
              id: featureId,
              phases: [],
              status: 'running',
              currentPhase: null,
              retryCount: 0,
              startTime: entry.timestamp,
              lastUpdate: entry.timestamp,
            });
          }

          const feature = features.get(featureId);
          feature.phases.push(entry);
          feature.lastUpdate = entry.timestamp;
          feature.currentPhase = entry.phase_id;

          // Update feature status based on latest phase
          if (entry.status === 'completed' && entry.next_phase === 'none') {
            feature.status = 'completed';
          } else if (entry.status === 'failed') {
            feature.status = 'failed';
          } else if (entry.status === 'needs_retry') {
            feature.status = 'retrying';
            feature.retryCount = (feature.retryCount || 0) + 1;
          } else {
            feature.status = 'running';
          }

          // Determine phase type
          if (entry.phase_id) {
            if (entry.phase_id.startsWith('plan_')) feature.lastPhaseType = 'plan';
            else if (entry.phase_id.startsWith('implement_')) feature.lastPhaseType = 'implement';
            else if (entry.phase_id.startsWith('validate_')) feature.lastPhaseType = 'validate';
            else if (entry.phase_id.startsWith('complete_')) feature.lastPhaseType = 'complete';
            else if (entry.phase_id.startsWith('simple_')) feature.lastPhaseType = 'simple';
          }
        }
      } catch (e) {
        console.error('Error parsing ledger line:', e.message);
      }
    }

    console.log(`Parsed Greg ledger: ${phases.size} phases, ${features.size} features`);
  } catch (error) {
    console.error('Error reading Greg ledger:', error.message);
  }

  // Always scan task files as fallback/supplement
  // This catches Greg tasks that weren't recorded to the ledger
  scanTaskFilesForGregData();
}

/**
 * Get feature statistics
 */
function getFeatureStats() {
  const featureArray = Array.from(features.values());
  return {
    total: featureArray.length,
    running: featureArray.filter(f => f.status === 'running').length,
    completed: featureArray.filter(f => f.status === 'completed').length,
    failed: featureArray.filter(f => f.status === 'failed').length,
    retrying: featureArray.filter(f => f.status === 'retrying').length,
  };
}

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

    // IMPROVED STATUS DETECTION:
    // 1. First check content for explicit completion/error markers
    // 2. Then check if any Claude processes are still running
    // 3. Use file age as a secondary signal, not primary
    const fileAge = Date.now() - stats.mtime.getTime();
    const isRecent = fileAge < 30000; // Updated in last 30 seconds
    const isStale = fileAge > 300000; // Not updated in 5 minutes

    // Check content for completion markers (most reliable)
    const contentStatus = detectTaskStatusFromContent(content);

    if (contentStatus === 'completed') {
      status = 'completed';
    } else if (contentStatus === 'error') {
      status = 'error';
    } else {
      // Content didn't have clear markers, use heuristics
      const hasClaudeProcesses = hasActiveClaudeProcesses();

      if (isStale) {
        // File hasn't been updated in 5+ minutes
        // If no Claude processes running, definitely completed
        // If Claude running but file stale, likely completed (different task)
        status = errorCount > 5 ? 'error' : 'completed';
      } else if (!isRecent && !hasClaudeProcesses) {
        // File not recently updated AND no Claude processes running
        status = errorCount > 5 ? 'error' : 'completed';
      } else if (isRecent && hasClaudeProcesses) {
        // File recently updated AND Claude processes running
        status = 'running';
      } else if (isRecent) {
        // File recently updated but no Claude processes
        // Could be a just-finished task - check error count
        status = errorCount > 5 ? 'error' : 'completed';
      } else {
        // Not recent, but Claude processes exist (different task running)
        status = 'completed';
      }
    }

    // Generate summary from tool calls
    const summary = toolCalls.length > 0
      ? `${toolCalls.length} tool calls`
      : 'No tool calls recorded';

    // Check for Greg phase data in the content
    const gregData = parseGregPhaseFromContent(content, taskId);
    const isGregTask = gregData && gregData.feature_id;

    const task = {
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

    // Add Greg-specific data if this is a Greg task
    if (isGregTask) {
      task.isGregTask = true;
      task.featureId = gregData.feature_id;
      task.phaseId = gregData.phase_id;
      task.gregStatus = gregData.status;
      task.gregMode = gregData.mode;
      task.gregSummary = gregData.summary;
      task.nextPhase = gregData.next_phase;
    }

    return task;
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

  // Handle API endpoint for Greg features
  if (req.url === '/api/features') {
    parseGregLedger(); // Refresh ledger data
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      features: Array.from(features.values()),
      phases: Array.from(phases.values()),
      stats: getFeatureStats(),
    }));
    return;
  }

  // Handle API endpoint for combined data
  if (req.url === '/api/all') {
    parseGregLedger(); // Refresh ledger data
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      tasks: Array.from(tasks.values()),
      taskStats: getStats(),
      features: Array.from(features.values()),
      phases: Array.from(phases.values()),
      featureStats: getFeatureStats(),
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

  // Refresh ledger data
  parseGregLedger();

  // Send initial state
  ws.send(JSON.stringify({
    type: 'init',
    tasks: Array.from(tasks.values()),
    stats: getStats(),
    features: Array.from(features.values()),
    phases: Array.from(phases.values()),
    featureStats: getFeatureStats(),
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
  // Watch task output files
  const watcher = chokidar.watch(`${CLAUDE_TMP_DIR}/**/tasks/*.output`, {
    persistent: true,
    ignoreInitial: false,
    followSymlinks: false,
    awaitWriteFinish: {
      stabilityThreshold: 500,
      pollInterval: 100,
    },
  });

  // Also watch Greg ledger file
  const ledgerWatcher = chokidar.watch(GREG_LEDGER_FILE, {
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 300,
      pollInterval: 100,
    },
  });

  ledgerWatcher.on('add', () => {
    console.log('Greg ledger file created');
    parseGregLedger();
    broadcast({
      type: 'features_updated',
      features: Array.from(features.values()),
      phases: Array.from(phases.values()),
      featureStats: getFeatureStats(),
    });
  });

  ledgerWatcher.on('change', () => {
    console.log('Greg ledger file updated');
    parseGregLedger();
    broadcast({
      type: 'features_updated',
      features: Array.from(features.values()),
      phases: Array.from(phases.values()),
      featureStats: getFeatureStats(),
    });
  });

  ledgerWatcher.on('error', (error) => {
    console.error('Ledger watcher error:', error);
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
╔══════════════════════════════════════════════════════════════╗
║                                                              ║
║   CLAUDE CODE AGENT MONITOR v2.0                             ║
║   Now with Greg Multi-Phase Tracking!                        ║
║                                                              ║
║   Server running at http://localhost:${PORT}                   ║
║   Watching tasks:   ${CLAUDE_TMP_DIR.padEnd(35)}    ║
║   Watching ledger:  ${GREG_LEDGER_FILE.padEnd(35)}    ║
║                                                              ║
╚══════════════════════════════════════════════════════════════╝
`);

  scanExistingTasks();
  parseGregLedger();
  setupWatcher();
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  wss.close();
  server.close();
  process.exit(0);
});
