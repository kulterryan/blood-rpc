#!/usr/bin/env bash
# Idempotent setup for the Laravel (Octane + FrankenPHP worker) benchmark server.
#
# Creates everything under blood-bench/.build/laravel (gitignored):
#   .build/laravel/bin/frankenphp   static FrankenPHP binary (v1.14.2 by default)
#   .build/laravel/app/             Laravel app (composer create-project + laravel/octane)
#
# Then installs our routes/bootstrap templates, the Octane FrankenPHP worker,
# writes Caddyfile.bench, and warms route + config caches.
#
# Env:
#   FRANKENPHP_VERSION  FrankenPHP release tag (default: v1.14.2)
#   LARAVEL_VERSION     Optional laravel/laravel constraint, e.g. "^12.0"
#
# Prerequisites: php (8.2+) and composer on PATH (or /opt/homebrew/bin, /usr/local/bin).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BENCH_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILD_DIR="$BENCH_DIR/.build/laravel"
BIN_DIR="$BUILD_DIR/bin"
APP_DIR="$BUILD_DIR/app"
FRANKENPHP_BIN="$BIN_DIR/frankenphp"
CADDYFILE="$APP_DIR/Caddyfile.bench"
FRANKENPHP_VERSION="${FRANKENPHP_VERSION:-v1.14.2}"

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

log() { printf '[laravel-setup] %s\n' "$*"; }
die() { printf '[laravel-setup] ERROR: %s\n' "$*" >&2; exit 1; }

command -v php >/dev/null 2>&1 || die "php not found. Install it first: HOMEBREW_NO_AUTO_UPDATE=1 brew install php composer"
command -v composer >/dev/null 2>&1 || die "composer not found. Install it first: HOMEBREW_NO_AUTO_UPDATE=1 brew install php composer"

mkdir -p "$BIN_DIR"

# 1. FrankenPHP static binary (skipped when already present and runnable).
if [[ -x "$FRANKENPHP_BIN" ]] && "$FRANKENPHP_BIN" version >/dev/null 2>&1; then
	log "FrankenPHP already installed: $("$FRANKENPHP_BIN" version 2>/dev/null | head -n 1)"
else
	case "$(uname -s)-$(uname -m)" in
		Darwin-arm64) asset="frankenphp-mac-arm64" ;;
		Darwin-x86_64) asset="frankenphp-mac-x86_64" ;;
		Linux-x86_64) asset="frankenphp-linux-x86_64" ;;
		Linux-aarch64 | Linux-arm64) asset="frankenphp-linux-aarch64" ;;
		*) die "No known FrankenPHP asset for $(uname -s)-$(uname -m)" ;;
	esac
	url="https://github.com/php/frankenphp/releases/download/${FRANKENPHP_VERSION}/${asset}"
	log "Downloading FrankenPHP ${FRANKENPHP_VERSION} (${asset})..."
	tmp="$BIN_DIR/frankenphp.download"
	rm -f "$tmp"
	curl -fsSL --no-progress-meter --retry 3 -o "$tmp" "$url"
	chmod +x "$tmp"
	mv -f "$tmp" "$FRANKENPHP_BIN"
	"$FRANKENPHP_BIN" version >/dev/null 2>&1 || die "Downloaded FrankenPHP binary failed to run"
	log "FrankenPHP installed: $("$FRANKENPHP_BIN" version 2>/dev/null | head -n 1)"
fi

# 2. Laravel app via composer (skipped when artisan already exists).
if [[ ! -f "$APP_DIR/artisan" ]]; then
	log "Creating Laravel project with composer (this downloads the framework)..."
	rm -rf "$APP_DIR"
	constraint="${LARAVEL_VERSION:+laravel/laravel:$LARAVEL_VERSION}"
	composer create-project "${constraint:-laravel/laravel}" "$APP_DIR" \
		--no-interaction --no-progress --prefer-dist --ignore-platform-req=php
else
	log "Laravel app already exists: $APP_DIR"
fi

# 3. laravel/octane (skipped when already installed in vendor).
if [[ ! -f "$APP_DIR/vendor/laravel/octane/composer.json" ]]; then
	log "Installing laravel/octane..."
	(cd "$APP_DIR" && composer require laravel/octane \
		--no-interaction --no-progress --prefer-dist --ignore-platform-req=php)
fi

# 4. Our routes, todo state service, stateless bootstrap + Caddyfile.
log "Writing routes/api.php, app/Support/TodoBench.php, bootstrap/app.php, Caddyfile.bench..."
mkdir -p "$APP_DIR/app/Support"
install -m 0644 "$SCRIPT_DIR/templates/routes_api.php" "$APP_DIR/routes/api.php"
install -m 0644 "$SCRIPT_DIR/templates/TodoBench.php" "$APP_DIR/app/Support/TodoBench.php"
install -m 0644 "$SCRIPT_DIR/templates/bootstrap_app.php" "$APP_DIR/bootstrap/app.php"
install -m 0644 "$SCRIPT_DIR/templates/Caddyfile" "$CADDYFILE"

# 5. Octane FrankenPHP worker entrypoint (public/frankenphp-worker.php).
if [[ ! -f "$APP_DIR/public/frankenphp-worker.php" || ! -f "$APP_DIR/config/octane.php" ]]; then
	log "Installing Octane FrankenPHP worker..."
	(cd "$APP_DIR" && "$FRANKENPHP_BIN" php-cli artisan octane:install \
		--server=frankenphp --no-interaction)
fi

# 6. Production caches: route cache, then config cache.
log "Caching routes and config..."
(
	cd "$APP_DIR"
	export APP_ENV=production APP_DEBUG=false OCTANE_SERVER=frankenphp
	"$FRANKENPHP_BIN" php-cli artisan route:cache --no-interaction
	"$FRANKENPHP_BIN" php-cli artisan config:cache --no-interaction
)

log "Done. Start with: PORT=4114 $SCRIPT_DIR/start.sh"
