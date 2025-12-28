#!/bin/bash
#
# Claude Agent Monitor - Daemon Control Script
#
# This script manages the launchd services for the monitor.
# Copy this to bin/daemon and customize for your setup.
#

set -e

# ============================================
# CONFIGURATION - Customize these values
# ============================================

# Your macOS username
USERNAME="$(whoami)"

# Where you installed claude-agent-monitor
INSTALL_PATH="$(cd "$(dirname "$0")/.." && pwd)"

# Launchd service labels (must match plist filenames)
SERVER_LABEL="com.${USERNAME}.claude-monitor-server"
TUNNEL_LABEL="com.${USERNAME}.claude-monitor-tunnel"

# Paths
LAUNCHD_DIR="$INSTALL_PATH/launchd"
PLIST_SERVER="$LAUNCHD_DIR/${SERVER_LABEL}.plist"
PLIST_TUNNEL="$LAUNCHD_DIR/${TUNNEL_LABEL}.plist"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"

# ============================================
# Functions
# ============================================

generate_plists() {
    echo "Generating launchd plist files..."
    mkdir -p "$LAUNCHD_DIR"

    # Copy from examples and replace placeholders
    sed -e "s|{{USERNAME}}|$USERNAME|g" \
        -e "s|{{INSTALL_PATH}}|$INSTALL_PATH|g" \
        -e "s|{{HOME}}|$HOME|g" \
        "$INSTALL_PATH/examples/com.user.claude-monitor-server.plist" > "$PLIST_SERVER"

    sed -e "s|{{USERNAME}}|$USERNAME|g" \
        -e "s|{{INSTALL_PATH}}|$INSTALL_PATH|g" \
        -e "s|{{HOME}}|$HOME|g" \
        -e "s|{{TUNNEL_NAME}}|claude-monitor|g" \
        "$INSTALL_PATH/examples/com.user.claude-monitor-tunnel.plist" > "$PLIST_TUNNEL"

    echo "Generated: $PLIST_SERVER"
    echo "Generated: $PLIST_TUNNEL"
}

install_service() {
    if [ ! -f "$PLIST_SERVER" ]; then
        generate_plists
    fi

    mkdir -p "$LAUNCH_AGENTS_DIR"

    # Symlink to LaunchAgents
    ln -sf "$PLIST_SERVER" "$LAUNCH_AGENTS_DIR/"
    ln -sf "$PLIST_TUNNEL" "$LAUNCH_AGENTS_DIR/"

    echo "Installed launchd services"
    echo "  Server: $SERVER_LABEL"
    echo "  Tunnel: $TUNNEL_LABEL"
}

uninstall_service() {
    launchctl bootout "gui/$(id -u)/$SERVER_LABEL" 2>/dev/null || true
    launchctl bootout "gui/$(id -u)/$TUNNEL_LABEL" 2>/dev/null || true

    rm -f "$LAUNCH_AGENTS_DIR/$SERVER_LABEL.plist"
    rm -f "$LAUNCH_AGENTS_DIR/$TUNNEL_LABEL.plist"

    echo "Uninstalled launchd services"
}

start_service() {
    launchctl bootstrap "gui/$(id -u)" "$PLIST_SERVER" 2>/dev/null || \
        launchctl kickstart -k "gui/$(id -u)/$SERVER_LABEL"
    echo "Started monitor server"

    if [ -f "$PLIST_TUNNEL" ] && [ -f "$INSTALL_PATH/.tunnel/cloudflare.env" ]; then
        launchctl bootstrap "gui/$(id -u)" "$PLIST_TUNNEL" 2>/dev/null || \
            launchctl kickstart -k "gui/$(id -u)/$TUNNEL_LABEL"
        echo "Started tunnel"
    fi
}

stop_service() {
    launchctl bootout "gui/$(id -u)/$SERVER_LABEL" 2>/dev/null || true
    launchctl bootout "gui/$(id -u)/$TUNNEL_LABEL" 2>/dev/null || true
    echo "Stopped services"
}

status_service() {
    echo "=== Service Status ==="
    echo ""
    echo "Server ($SERVER_LABEL):"
    if launchctl print "gui/$(id -u)/$SERVER_LABEL" &>/dev/null; then
        echo "  Status: RUNNING"
        echo "  PID: $(launchctl print "gui/$(id -u)/$SERVER_LABEL" 2>/dev/null | grep -E "^\s+pid" | awk '{print $3}')"
    else
        echo "  Status: STOPPED"
    fi
    echo ""
    echo "Tunnel ($TUNNEL_LABEL):"
    if launchctl print "gui/$(id -u)/$TUNNEL_LABEL" &>/dev/null; then
        echo "  Status: RUNNING"
    else
        echo "  Status: STOPPED"
    fi
}

show_logs() {
    echo "=== Monitor Logs ==="
    tail -f "$INSTALL_PATH/.monitor.log" "$INSTALL_PATH/.tunnel.log" 2>/dev/null
}

# ============================================
# Main
# ============================================

case "${1:-}" in
    generate)
        generate_plists
        ;;
    install)
        install_service
        ;;
    uninstall)
        uninstall_service
        ;;
    start)
        start_service
        ;;
    stop)
        stop_service
        ;;
    restart)
        stop_service
        sleep 1
        start_service
        ;;
    status)
        status_service
        ;;
    logs)
        show_logs
        ;;
    autostart)
        # Enable RunAtLoad in plists
        sed -i '' 's|<key>RunAtLoad</key>.*<false/>|<key>RunAtLoad</key><true/>|' "$PLIST_SERVER" "$PLIST_TUNNEL"
        echo "Auto-start enabled"
        ;;
    noautostart)
        sed -i '' 's|<key>RunAtLoad</key>.*<true/>|<key>RunAtLoad</key><false/>|' "$PLIST_SERVER" "$PLIST_TUNNEL"
        echo "Auto-start disabled"
        ;;
    *)
        echo "Usage: $0 {generate|install|uninstall|start|stop|restart|status|logs|autostart|noautostart}"
        echo ""
        echo "Commands:"
        echo "  generate    - Generate launchd plist files from examples"
        echo "  install     - Install as launchd service"
        echo "  uninstall   - Remove the service"
        echo "  start       - Start the daemon"
        echo "  stop        - Stop the daemon"
        echo "  restart     - Restart the daemon"
        echo "  status      - Check daemon status"
        echo "  logs        - Tail log files"
        echo "  autostart   - Enable auto-start at login"
        echo "  noautostart - Disable auto-start at login"
        exit 1
        ;;
esac
