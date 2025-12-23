/**
 * Claude Code Agent Monitor - Client Application
 */

class AgentMonitor {
  constructor() {
    this.tasks = new Map();
    this.selectedTaskId = null;
    this.currentFilter = 'all';
    this.ws = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;

    this.init();
  }

  init() {
    this.bindElements();
    this.bindEvents();
    this.connectWebSocket();
  }

  bindElements() {
    this.elements = {
      connectionStatus: document.getElementById('connection-status'),
      lastUpdate: document.getElementById('last-update'),
      statTotal: document.getElementById('stat-total'),
      statRunning: document.getElementById('stat-running'),
      statCompleted: document.getElementById('stat-completed'),
      statError: document.getElementById('stat-error'),
      taskList: document.getElementById('task-list'),
      emptyState: document.getElementById('empty-state'),
      detailPanel: document.getElementById('task-detail-panel'),
      panelContent: document.getElementById('panel-content'),
      closeDetail: document.getElementById('close-detail'),
      filterBtns: document.querySelectorAll('.filter-btn'),
      wsUrl: document.getElementById('ws-url'),
    };
  }

  bindEvents() {
    this.elements.filterBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        this.setFilter(btn.dataset.filter);
      });
    });

    this.elements.closeDetail.addEventListener('click', () => {
      this.closeDetailPanel();
    });

    document.querySelectorAll('.stat').forEach(stat => {
      stat.addEventListener('click', () => {
        const type = stat.dataset.type;
        if (type !== 'total') {
          this.setFilter(type);
        } else {
          this.setFilter('all');
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeDetailPanel();
      }
    });
  }

  connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = protocol + '//' + window.location.host;
    this.elements.wsUrl.textContent = wsUrl;

    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      console.log('[WS] Connected');
      this.reconnectAttempts = 0;
      this.updateConnectionStatus('connected');
    };

    this.ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        this.handleMessage(message);
      } catch (err) {
        console.error('[WS] Parse error:', err);
      }
    };

    this.ws.onclose = () => {
      console.log('[WS] Disconnected');
      this.updateConnectionStatus('disconnected');
      this.scheduleReconnect();
    };

    this.ws.onerror = (err) => {
      console.error('[WS] Error:', err);
      this.updateConnectionStatus('disconnected');
    };
  }

  scheduleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.log('[WS] Max reconnect attempts reached');
      return;
    }

    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    this.reconnectAttempts++;

    console.log('[WS] Reconnecting in ' + delay + 'ms (attempt ' + this.reconnectAttempts + ')');
    setTimeout(() => this.connectWebSocket(), delay);
  }

  updateConnectionStatus(status) {
    this.elements.connectionStatus.className = 'connection-status ' + status;
    this.elements.connectionStatus.querySelector('.status-text').textContent =
      status === 'connected' ? 'Connected' : 'Disconnected';
  }

  handleMessage(message) {
    switch (message.type) {
      case 'init':
        this.handleInit(message);
        break;
      case 'task_added':
        this.handleTaskAdded(message);
        break;
      case 'task_updated':
        this.handleTaskUpdated(message);
        break;
      case 'task_removed':
        this.handleTaskRemoved(message);
        break;
      case 'task_detail':
        this.handleTaskDetail(message);
        break;
    }

    this.updateLastUpdate();
  }

  handleInit(message) {
    this.tasks.clear();
    message.tasks.forEach(task => {
      this.tasks.set(task.id, task);
    });
    this.updateStats(message.stats);
    this.renderTaskList();
  }

  handleTaskAdded(message) {
    this.tasks.set(message.task.id, message.task);
    this.updateStats(message.stats);
    this.renderTaskList();
  }

  handleTaskUpdated(message) {
    this.tasks.set(message.task.id, message.task);
    this.updateStats(message.stats);
    this.renderTaskList();

    if (this.selectedTaskId === message.task.id) {
      this.renderDetailPanel(message.task);
    }
  }

  handleTaskRemoved(message) {
    this.tasks.delete(message.taskId);
    this.updateStats(message.stats);
    this.renderTaskList();

    if (this.selectedTaskId === message.taskId) {
      this.closeDetailPanel();
    }
  }

  handleTaskDetail(message) {
    this.renderDetailPanel(message.task);
  }

  updateStats(stats) {
    this.elements.statTotal.textContent = stats.total;
    this.elements.statRunning.textContent = stats.running;
    this.elements.statCompleted.textContent = stats.completed;
    this.elements.statError.textContent = stats.error;
  }

  updateLastUpdate() {
    const now = new Date();
    const time = now.toTimeString().split(' ')[0];
    this.elements.lastUpdate.textContent = 'Last update: ' + time;
  }

  setFilter(filter) {
    this.currentFilter = filter;
    this.elements.filterBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    this.renderTaskList();
  }

  getFilteredTasks() {
    let tasks = Array.from(this.tasks.values());

    if (this.currentFilter !== 'all') {
      tasks = tasks.filter(t => t.status === this.currentFilter);
    }

    return tasks.sort((a, b) => new Date(b.lastUpdate) - new Date(a.lastUpdate));
  }

  renderTaskList() {
    const tasks = this.getFilteredTasks();

    if (tasks.length === 0) {
      this.elements.emptyState.classList.remove('hidden');
      const cards = this.elements.taskList.querySelectorAll('.task-card');
      cards.forEach(card => card.remove());
      return;
    }

    this.elements.emptyState.classList.add('hidden');

    const html = tasks.map(task => this.renderTaskCard(task)).join('');
    
    const existingCards = this.elements.taskList.querySelectorAll('.task-card');
    existingCards.forEach(card => card.remove());
    
    this.elements.emptyState.insertAdjacentHTML('beforebegin', html);

    this.elements.taskList.querySelectorAll('.task-card').forEach(card => {
      card.addEventListener('click', () => {
        this.selectTask(card.dataset.taskId);
      });
    });
  }

  renderTaskCard(task) {
    const isActive = this.selectedTaskId === task.id;
    const time = this.formatTime(task.lastUpdate);

    return '<div class="task-card ' + task.status + (isActive ? ' active' : '') + '" data-task-id="' + task.id + '">' +
      '<div class="task-status-indicator"></div>' +
      '<div class="task-content">' +
        '<div class="task-header">' +
          '<span class="task-id">' + task.id + '</span>' +
          '<span class="task-time">' + time + '</span>' +
        '</div>' +
        '<div class="task-description">' + this.escapeHtml(task.description) + '</div>' +
        '<div class="task-meta">' +
          '<span class="task-meta-item">' + (task.toolCount || 0) + ' tools</span>' +
          '<span class="task-meta-item">' + this.formatDuration(task.duration) + '</span>' +
          '<span class="task-meta-item">' + this.formatSize(task.size) + '</span>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  selectTask(taskId) {
    this.selectedTaskId = taskId;
    this.renderTaskList();

    const task = this.tasks.get(taskId);
    if (task) {
      this.openDetailPanel();
      this.ws.send(JSON.stringify({ type: 'get_task', taskId: taskId }));
      this.renderDetailPanel(task);
    }
  }

  openDetailPanel() {
    this.elements.detailPanel.classList.add('open');
  }

  closeDetailPanel() {
    this.elements.detailPanel.classList.remove('open');
    this.selectedTaskId = null;
    this.renderTaskList();
  }

  renderDetailPanel(task) {
    let toolCallsHtml = '';
    if (task.toolCalls && task.toolCalls.length > 0) {
      const toolItems = task.toolCalls.slice(-10).map(tc => {
        return '<div class="tool-call">' +
          '<div class="tool-call-name">' + this.escapeHtml(tc.tool) + '</div>' +
          '<div class="tool-call-args">' + this.escapeHtml(tc.description || JSON.stringify(tc.args).slice(0, 100)) + '</div>' +
        '</div>';
      }).join('');
      
      toolCallsHtml = '<div class="detail-section">' +
        '<h4>Recent Tool Calls (' + task.toolCalls.length + ')</h4>' +
        '<div class="tool-calls-list">' + toolItems + '</div>' +
      '</div>';
    }

    let outputHtml = '';
    if (task.contentPreview || task.fullContent) {
      outputHtml = '<div class="detail-section">' +
        '<h4>Output Preview</h4>' +
        '<div class="output-preview">' + this.escapeHtml(task.fullContent || task.contentPreview) + '</div>' +
      '</div>';
    }

    this.elements.panelContent.innerHTML = 
      '<div class="detail-section">' +
        '<h4>Task ID</h4>' +
        '<div class="detail-value">' + task.id + '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h4>Status</h4>' +
        '<div class="detail-value status-' + task.status + '">' + task.status.toUpperCase() + '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h4>Description</h4>' +
        '<div class="detail-value">' + this.escapeHtml(task.description) + '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h4>Working Directory</h4>' +
        '<div class="detail-value">' + this.escapeHtml(task.workingDir || 'Unknown') + '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h4>Duration</h4>' +
        '<div class="detail-value">' + this.formatDuration(task.duration) + '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h4>Started</h4>' +
        '<div class="detail-value">' + new Date(task.startTime).toLocaleString() + '</div>' +
      '</div>' +
      '<div class="detail-section">' +
        '<h4>Last Update</h4>' +
        '<div class="detail-value">' + new Date(task.lastUpdate).toLocaleString() + '</div>' +
      '</div>' +
      toolCallsHtml +
      outputHtml;
  }

  formatTime(isoString) {
    const date = new Date(isoString);
    return date.toLocaleTimeString();
  }

  formatDuration(seconds) {
    if (!seconds) return '--';
    if (seconds < 60) return seconds + 's';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
    return Math.floor(seconds / 3600) + 'h ' + Math.floor((seconds % 3600) / 60) + 'm';
  }

  formatSize(bytes) {
    if (!bytes) return '--';
    if (bytes < 1024) return bytes + 'B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB';
    return (bytes / (1024 * 1024)).toFixed(1) + 'MB';
  }

  escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.agentMonitor = new AgentMonitor();
});
