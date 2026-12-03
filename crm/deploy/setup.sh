#!/usr/bin/env bash
# Oxiv Workspace – one-time server setup for a fresh Ubuntu 22.04 / 24.04 server.
#
# Run as root on the server:
#   curl -fsSLO https://raw.githubusercontent.com/udayk2111/oxiv/claude/cool-johnson-fy89ue/crm/deploy/setup.sh
#   bash setup.sh app.oxivhr.com you@example.com
#
# Installs Node.js 22 and Caddy (automatic HTTPS), installs the app as a service that
# starts on boot, opens only ports 22/80/443, and schedules a daily database backup.
# Safe to run again: it keeps the existing database and settings.
set -euo pipefail

REPO="udayk2111/oxiv"
BRANCH="${OXIV_BRANCH:-claude/cool-johnson-fy89ue}"
APP_DIR=/opt/oxiv
DATA_DIR=/var/lib/oxiv
CONF_DIR=/etc/oxiv

say()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

check_args() {
  [[ $EUID -eq 0 ]] || die "Run this as root (on DigitalOcean's Droplet Console you already are)."
  DOMAIN="${1:-}"; ADMIN_EMAIL="${2:-}"
  [[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] \
    || die "Usage: bash setup.sh app.oxivhr.com you@example.com   (domain in lowercase)"
  [[ "$ADMIN_EMAIL" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] \
    || die "Give the email for the first admin login, e.g. bash setup.sh $DOMAIN you@example.com"
}

install_packages() {
  say "Installing system packages"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https ufw cron
}

install_node() {
  if command -v node >/dev/null && [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]]; then
    say "Node.js $(node -v) already installed"; return
  fi
  say "Installing Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -q nodejs
}

install_caddy() {
  if command -v caddy >/dev/null; then say "Caddy already installed"; return; fi
  say "Installing Caddy web server (automatic HTTPS)"
  curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -y -q caddy
}

create_user_and_dirs() {
  say "Creating service user and folders"
  id oxiv >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin oxiv
  install -d -o oxiv -g oxiv -m 750 "$DATA_DIR" "$DATA_DIR/backups"
  install -d -m 755 "$CONF_DIR"
  echo "$BRANCH" > "$CONF_DIR/branch"
}

write_config() {
  say "Writing configuration"
  if [[ ! -f "$CONF_DIR/oxiv.env" ]]; then
    cat > "$CONF_DIR/oxiv.env" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
DATA_DIR=$DATA_DIR
TRUST_PROXY=1
ADMIN_EMAIL=$ADMIN_EMAIL
PUBLIC_ORIGINS=https://oxiv.in,https://www.oxiv.in,https://oxivhr.com,https://www.oxivhr.com
EOF
    chmod 640 "$CONF_DIR/oxiv.env"
    chgrp oxiv "$CONF_DIR/oxiv.env"
  fi

  cat > /etc/systemd/system/oxiv.service <<EOF
[Unit]
Description=Oxiv Workspace (recruitment & sales)
After=network.target

[Service]
User=oxiv
Group=oxiv
WorkingDirectory=$APP_DIR
EnvironmentFile=$CONF_DIR/oxiv.env
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning $APP_DIR/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA_DIR

[Install]
WantedBy=multi-user.target
EOF

  cat > /etc/caddy/Caddyfile <<EOF
{
	email $ADMIN_EMAIL
}

$DOMAIN {
	encode gzip
	request_body {
		max_size 10MB
	}
	reverse_proxy 127.0.0.1:3000
}
EOF

  cat > /etc/cron.d/oxiv-backup <<EOF
# Daily database backup at 02:15 server time; keeps the last 30 copies in $DATA_DIR/backups
15 2 * * * oxiv cd $APP_DIR && DATA_DIR=$DATA_DIR BACKUP_DIR=$DATA_DIR/backups /usr/bin/node --disable-warning=ExperimentalWarning scripts/backup.js >> $DATA_DIR/backup.log 2>&1
EOF
  chmod 644 /etc/cron.d/oxiv-backup
}

install_update_command() {
  say "Installing the 'oxiv-update' command"
  cat > /usr/local/bin/oxiv-update <<'UPDATE'
#!/usr/bin/env bash
# Download the latest Oxiv Workspace code, back up the database, and restart.
# Usage: oxiv-update            (uses the branch in /etc/oxiv/branch)
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 1; }
REPO="udayk2111/oxiv"
BRANCH="$(cat /etc/oxiv/branch)"
APP_DIR=/opt/oxiv
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
echo "Downloading $REPO ($BRANCH)…"
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$TMP" --strip-components=1
[[ -f "$TMP/crm/server.js" ]] || { echo "Download did not contain the app" >&2; exit 1; }
echo "Installing packages…"
(cd "$TMP/crm" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
if [[ -f /var/lib/oxiv/oxiv.db && -d "$APP_DIR" ]]; then
  echo "Backing up the database first…"
  (cd "$APP_DIR" && runuser -u oxiv -- env DATA_DIR=/var/lib/oxiv BACKUP_DIR=/var/lib/oxiv/backups \
    node --disable-warning=ExperimentalWarning scripts/backup.js)
fi
rm -rf "$APP_DIR.prev"
[[ -d "$APP_DIR" ]] && mv "$APP_DIR" "$APP_DIR.prev"
mv "$TMP/crm" "$APP_DIR"
chown -R root:root "$APP_DIR"
chmod -R a+rX "$APP_DIR"
if [[ -z "${OXIV_NO_RESTART:-}" ]] && command -v systemctl >/dev/null && [[ -d /run/systemd/system ]]; then
  systemctl restart oxiv
  sleep 2
  systemctl is-active --quiet oxiv && echo "Oxiv Workspace updated and running." || { echo "Service failed to start – see: journalctl -u oxiv -n 50" >&2; exit 1; }
fi
UPDATE
  chmod 755 /usr/local/bin/oxiv-update
}

setup_firewall() {
  say "Configuring firewall (SSH, HTTP, HTTPS only)"
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
}

start_services() {
  say "Starting Oxiv Workspace"
  systemctl daemon-reload
  systemctl enable --now cron >/dev/null 2>&1 || true
  systemctl enable oxiv >/dev/null
  systemctl restart oxiv
  systemctl enable caddy >/dev/null
  systemctl restart caddy
  for _ in $(seq 1 15); do
    curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && return
    sleep 1
  done
  die "The app did not start. See the log with: journalctl -u oxiv -n 50"
}

check_dns() {
  local ip dns
  ip="$(curl -fsS -4 --max-time 5 https://ifconfig.me 2>/dev/null || hostname -I | awk '{print $1}')"
  dns="$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}')"
  if [[ "$dns" == "$ip" ]]; then
    DNS_MSG="DNS is set up correctly: $DOMAIN → $ip. HTTPS may take a minute to activate."
  else
    DNS_MSG="DNS NOT READY: $DOMAIN points to '${dns:-nothing}', but this server is $ip.
   Add an A record named 'app' pointing to $ip at your domain provider.
   HTTPS starts automatically once it's correct (can take up to an hour)."
  fi
}

finish() {
  local pw=""
  [[ -n "$FIRST_RUN" ]] && pw="$(journalctl -u oxiv --no-pager 2>/dev/null | sed -n 's/.*Temporary password: *//p' | tail -1)"
  check_dns
  printf '\n\033[1;32m============================================================\033[0m\n'
  echo " Oxiv Workspace is installed."
  echo
  echo " Address:   https://$DOMAIN"
  echo " Login:     $ADMIN_EMAIL"
  if [[ -n "$pw" ]]; then
    echo " Password:  $pw"
    echo "            (temporary – change it after signing in, under 'My account')"
  else
    echo " Password:  (unchanged – use your existing password)"
  fi
  echo
  echo " $DNS_MSG"
  echo
  echo " Useful commands:"
  echo "   oxiv-update                 install the latest version"
  echo "   systemctl status oxiv       is the app running?"
  echo "   journalctl -u oxiv -n 50    recent app log"
  printf '\033[1;32m============================================================\033[0m\n'
}

main() {
  check_args "$@"
  FIRST_RUN=""
  [[ -f "$DATA_DIR/oxiv.db" ]] || FIRST_RUN=1
  install_packages
  install_node
  install_caddy
  create_user_and_dirs
  write_config
  install_update_command
  say "Downloading and installing the app"
  OXIV_NO_RESTART=1 /usr/local/bin/oxiv-update
  setup_firewall
  start_services
  finish
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
