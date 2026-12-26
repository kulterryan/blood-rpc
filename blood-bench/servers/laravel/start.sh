#!/usr/bin/env bash
# Start the Laravel Octane (FrankenPHP worker mode) benchmark server.
#
#   PORT=4114 ./blood-bench/servers/laravel/start.sh
#
# Env:
#   PORT         Listen port on 127.0.0.1 (default: 4114)
#   APP_ENV      Default: production
#   APP_DEBUG    Default: false
#   MAX_REQUESTS Max requests per Octane worker (default: 10000000)
#
# Requires `setup.sh` to have been run first (builds .build/laravel/app + FrankenPHP).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BENCH_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILD_DIR="$BENCH_DIR/.build/laravel"
APP_DIR="$BUILD_DIR/app"
FRANKENPHP_BIN="$BUILD_DIR/bin/frankenphp"
CADDYFILE="$APP_DIR/Caddyfile.bench"

if [[ ! -x "$FRANKENPHP_BIN" || ! -f "$APP_DIR/artisan" || ! -f "$CADDYFILE" ]]; then
	echo "Laravel benchmark server is not set up yet. Run: $SCRIPT_DIR/setup.sh" >&2
	exit 1
fi

export APP_ENV="${APP_ENV:-production}"
export APP_DEBUG="${APP_DEBUG:-false}"
export OCTANE_SERVER="${OCTANE_SERVER:-frankenphp}"
export APP_BASE_PATH="$APP_DIR"
export APP_PUBLIC_PATH="$APP_DIR/public"
export PORT="${PORT:-4114}"
export MAX_REQUESTS="${MAX_REQUESTS:-10000000}"

cd "$APP_DIR"
exec "$FRANKENPHP_BIN" run --config "$CADDYFILE"
