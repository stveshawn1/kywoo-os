#!/bin/bash
# Kywoo Claude Code sync hook.
# Called by Claude Code's Stop hook after each assistant response.
# Syncs ALL JSONL files in the current project (server deduplicates via last_user_uuid).

# Skip sync for Kywoo-spawned agent sessions (prevents feedback loop)
[ "$KYWOO_SPAWNED" = "1" ] && exit 0

CLAUDE_DIR="$HOME/.claude/projects"

# Auto-detect Kywoo server port (try 3001-3010)
find_server() {
  for port in 3001 3002 3003 3004 3005 3006 3007 3008 3009 3010; do
    if curl -s --max-time 1 "http://localhost:$port/health" | grep -q '"ok"' 2>/dev/null; then
      echo "http://localhost:$port"
      return 0
    fi
  done
  return 1
}

# Main
CWD=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
ENCODED=$(echo "$CWD" | sed 's|/|-|g')
PROJECT_DIR="$CLAUDE_DIR/$ENCODED"

if [ ! -d "$PROJECT_DIR" ]; then
  exit 0
fi

KYWOO_SERVER="${KYWOO_SERVER:-$(find_server)}"
if [ -z "$KYWOO_SERVER" ]; then
  exit 0
fi

# Sync ALL JSONL files in this project directory
for jsonl in "$PROJECT_DIR"/*.jsonl; do
  [ -f "$jsonl" ] || continue
  curl -s -X POST "$KYWOO_SERVER/api/ingest/sync" \
    -H "Content-Type: application/json" \
    -d "{\"jsonlPath\": \"$jsonl\"}" \
    > /dev/null 2>&1 &
done

exit 0
