#!/usr/bin/env bash
set -euo pipefail

# One-command build, self-test, atomic swap, and restart script for MoJuan on Ubuntu 24.04.
# Run inside /opt/quiz-apps/kaoshibao-src (never touches /opt/quiz-apps/kaoshibao-data/mojuan.db* or /opt/quiz-apps/qizhai).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

SKIP_BUILD=0
if [ "${1:-}" = "--skip-build" ]; then
  SKIP_BUILD=1
elif [ "${1:-}" != "" ]; then
  echo "Usage: $0 [--skip-build]" >&2
  exit 1
fi

NODE_BIN="${NODE_BIN:-/usr/local/bin/node}"
if [ ! -x "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node)"
fi

API_TARGET="/opt/quiz-apps/kaoshibao-api/mojuan-api.mjs"
FRONTEND_TARGET="/opt/quiz-apps/kaoshibao"
STAGE_API="/tmp/mojuan-api.new.mjs"
STAGE_FRONTEND="/opt/quiz-apps/kaoshibao.next"
PREV_FRONTEND="/opt/quiz-apps/kaoshibao.prev"

if [ "$SKIP_BUILD" -eq 0 ]; then
  if [ ! -d "$SCRIPT_DIR/node_modules" ]; then
    echo "错误：未检测到 node_modules，请先执行一次安装依赖：" >&2
    echo "  cd $SCRIPT_DIR && npm ci" >&2
    exit 1
  fi

  echo "[1/5] Running typecheck..."
  npm run typecheck

  echo "[2/5] Running tests (vitest run)..."
  npm test

  echo "[3/5] Building frontend SPA & Node ESM server bundle..."
  NODE_OPTIONS="--max-old-space-size=1024" npm run build
else
  echo "[1-3/5] --skip-build enabled, checking prebuilt artifacts..."
  if [ ! -d "$SCRIPT_DIR/dist" ] || [ ! -f "$SCRIPT_DIR/dist/index.html" ]; then
    echo "错误：未找到 $SCRIPT_DIR/dist/index.html" >&2
    exit 1
  fi
  if [ ! -f "$SCRIPT_DIR/dist-server/mojuan-api.mjs" ]; then
    echo "错误：未找到 $SCRIPT_DIR/dist-server/mojuan-api.mjs" >&2
    exit 1
  fi
fi

echo "[4/5] Staging backend bundle and running --self-test..."
cp "$SCRIPT_DIR/dist-server/mojuan-api.mjs" "$STAGE_API"
SELF_TEST_OUT="$("$NODE_BIN" --no-warnings=ExperimentalWarning "$STAGE_API" --self-test)"
echo "$SELF_TEST_OUT"
if ! printf '%s\n' "$SELF_TEST_OUT" | grep -q "SELF_TEST_OK"; then
  rm -f "$STAGE_API"
  echo "错误：后端 --self-test 未通过，已中止发布（线上文件未改动）" >&2
  exit 1
fi

echo "[5/5] Installing API bundle, atomically swapping frontend dist, and restarting mojuan-api..."
install -m 0755 "$STAGE_API" "$API_TARGET"
rm -f "$STAGE_API"

rm -rf "$STAGE_FRONTEND" "$PREV_FRONTEND"
mkdir -p "$STAGE_FRONTEND"
cp -a "$SCRIPT_DIR/dist/." "$STAGE_FRONTEND/"
if [ -d "$FRONTEND_TARGET" ]; then
  mv "$FRONTEND_TARGET" "$PREV_FRONTEND"
fi
mv "$STAGE_FRONTEND" "$FRONTEND_TARGET"
rm -rf "$PREV_FRONTEND"

systemctl restart mojuan-api
sleep 1.5

SERVICE_STATE="$(systemctl is-active mojuan-api)"
echo "mojuan-api status: $SERVICE_STATE"
if [ "$SERVICE_STATE" != "active" ]; then
  echo "错误：mojuan-api 未处于 active 状态，请检查 journalctl -u mojuan-api -n 80 --no-pager" >&2
  exit 1
fi

HEALTH_OUT="$(curl -sf http://127.0.0.1:3101/api/v1/health)"
echo "Health check: $HEALTH_OUT"
echo "Deploy succeeded!"
