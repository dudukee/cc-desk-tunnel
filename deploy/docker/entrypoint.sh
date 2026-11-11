#!/usr/bin/env bash
set -euo pipefail
umask 077
mkdir -p /data/home /data/state /data/workspace
if [ ! -r /data/config/service.env ] || [ ! -w /data/home ] || [ ! -w /data/state ]; then
  echo "Run manage.sh init first; data must be writable by container uid 1000." >&2
  exit 1
fi
[ "${1:-}" = server ] || exec "$@"

# 程序、CLI 和 SDK 只从镜像加载，旧数据卷中的 overlay、CLI 副本和 runtime pin 不参与启动。
export PATH="/opt/runtime/node/bin:/opt/runtime/cli/bin:$PATH"
export CLAUDE_PATH=/opt/runtime/cli/bin/claude
VERSION="$(node -p "require('/app/apps/desktop/package.json').version")"
echo "Starting program $VERSION from /app"
exec node --env-file=/data/config/service.env /app/apps/server/src/main.ts
