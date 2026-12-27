#!/usr/bin/env bash
# One command per client: a separate DM Autopilot for each client on its own subdomain.
#
#   scripts/client.sh add <name> <instagram_username>   # e.g. add kalyanakuri kalyanakuri.in  ->  https://kalyanakuri.zealcoder.in
#       [--trial 14] [--apps dm,scheduler] [--email them@example.com]   # free trial: length in days, tools, their address
#   scripts/client.sh trials                             # create the instances of trials approved on the Clients page
#   scripts/client.sh trials --install                   # do that automatically, every minute (--uninstall stops it)
#   scripts/client.sh list
#   scripts/client.sh password <name>
#   scripts/client.sh remove <name> [--purge]            # --purge also deletes the client's data volume
#   scripts/client.sh sync                               # rebuild generated files and restart everything
#
# Run it on the server, in the app folder (next to docker-compose.yml and .env). Each client gets its own container,
# its own SQLite data volume, its own login, and HTTPS from Caddy. Instagram webhooks keep arriving at the main
# instance (Meta allows one callback URL per app), which passes them on; each client only acts on its own account.
#
# Once, before the first client: point a wildcard DNS record  *.<root domain>  (A record) at this server.
#
# Caddy: works with the caddy container from docker-compose.yml, or with a Caddy installed on the host (systemd). With a
# host Caddy each client listens on 127.0.0.1:<port> (from 3101) and its site goes to /etc/caddy/clients. Detected
# automatically; CADDY_MODE=docker or CADDY_MODE=host in .env forces it.
#
# Options: --no-start (only write files; used by tests).
set -euo pipefail
cd "$(dirname "$0")/.."

CLIENTS_DIR="${CLIENTS_DIR:-clients}"
SHARED="$CLIENTS_DIR/shared"
COMPOSE_CLIENTS="${COMPOSE_CLIENTS:-docker-compose.clients.yml}"
RESERVED="insta www app api n8n mail admin shared"

die() { echo "error: $*" >&2; exit 1; }
envget() { # envget FILE KEY
  [ -f "$1" ] || return 0
  grep -E "^$2=" "$1" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true
}
rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "$1" || true; }

[ -f .env ] || die "run this in the app folder on the server (no .env here)"
MAIN_URL="$(envget .env BASE_URL)"; MAIN_URL="${MAIN_URL%/}"
[ -n "$MAIN_URL" ] || die "BASE_URL is not set in .env"
MAIN_HOST="${MAIN_URL#*://}"; MAIN_HOST="${MAIN_HOST%%/*}"
ROOT_DOMAIN="$(envget .env CLIENT_ROOT_DOMAIN)"
[ -n "$ROOT_DOMAIN" ] || ROOT_DOMAIN="${MAIN_HOST#*.}"   # insta.zealcoder.in -> zealcoder.in

NO_START=0; TRIAL=""; TRIAL_APPS=""; EMAIL=""; REQUEST=""
ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-start) NO_START=1 ;;
    --trial | --apps | --email | --request)
      [ $# -ge 2 ] || die "$1 needs a value"
      case "$1" in --trial) TRIAL="$2" ;; --apps) TRIAL_APPS="$2" ;; --email) EMAIL="$2" ;; --request) REQUEST="$2" ;; esac
      shift ;;
    *) ARGS+=("$1") ;;
  esac
  shift
done
set -- "${ARGS[@]+"${ARGS[@]}"}"

dc() {
  local files=(-f docker-compose.yml)
  [ -f "$COMPOSE_CLIENTS" ] && files+=(-f "$COMPOSE_CLIENTS")
  # The server-only override (host Caddy port, existing data volume), last so it wins: same files as the deploy workflow.
  # Without it, starting a client would recreate the main app with the wrong port and an empty volume.
  [ -f docker-compose.override.yml ] && files+=(-f docker-compose.override.yml)
  if docker compose version >/dev/null 2>&1; then docker compose "${files[@]}" "$@"; else docker-compose "${files[@]}" "$@"; fi
}

clients() { # names of configured clients
  [ -d "$CLIENTS_DIR" ] || return 0
  for f in "$CLIENTS_DIR"/*/.env; do [ -f "$f" ] && basename "$(dirname "$f")"; done | grep -v '^shared$' || true
}

CADDY_MODE="$(envget .env CADDY_MODE)"
if [ -z "$CADDY_MODE" ]; then
  CADDY_MODE=docker
  if [ -f docker-compose.override.yml ] && systemctl is-active --quiet caddy 2>/dev/null; then CADDY_MODE=host; fi
fi
CADDY_ETC="$(envget .env CADDY_HOST_DIR)"; CADDY_ETC="${CADDY_ETC:-/etc/caddy}"
CLIENT_MEM="$(envget .env CLIENT_MEM)"; CLIENT_MEM="${CLIENT_MEM:-512m}"

free_port() { # first port from 3101 that no client has and nothing listens on
  local p=3101
  while grep -qsx "CLIENT_HOST_PORT=$p" "$CLIENTS_DIR"/*/.env || (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; do p=$((p + 1)); done
  echo "$p"
}
upstream() { # where Caddy reaches client $1
  if [ "$CADDY_MODE" = host ]; then echo "127.0.0.1:$(envget "$CLIENTS_DIR/$1/.env" CLIENT_HOST_PORT)"; else echo "client-$1:3000"; fi
}

generate() {
  mkdir -p "$SHARED/caddy"
  local names; names="$(clients)"
  # Every client needs a control key so the main dashboard's Clients page can switch its tools (older clients get one here).
  for n in $names; do
    if [ -z "$(envget "$CLIENTS_DIR/$n/.env" CONTROL_SECRET)" ]; then printf 'CONTROL_SECRET=%s\n' "$(rand 48)" >>"$CLIENTS_DIR/$n/.env"; fi
    if [ "$CADDY_MODE" = host ] && [ -z "$(envget "$CLIENTS_DIR/$n/.env" CLIENT_HOST_PORT)" ]; then
      printf 'CLIENT_HOST_PORT=%s\n' "$(free_port)" >>"$CLIENTS_DIR/$n/.env"
    fi
  done
  local tmp="$COMPOSE_CLIENTS.tmp"
  {
    echo "# Generated by scripts/client.sh - do not edit by hand."
    echo "services:"
    if [ -z "$names" ]; then echo "  {}"; fi
    for n in $names; do cat <<EOF
  client-$n:
    image: insta-app:latest
    restart: unless-stopped
    env_file: $CLIENTS_DIR/$n/.env
    environment:
      DATA_DIR: /data
    volumes:
      - client-$n-data:/data
    expose:
      - "3000"
    read_only: true
    tmpfs:
      - /tmp
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    cap_add: [CHOWN, SETUID, SETGID, DAC_OVERRIDE, FOWNER]
    pids_limit: 256
    mem_limit: $CLIENT_MEM
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
EOF
      if [ "$CADDY_MODE" = host ]; then printf '    ports:\n      - "%s:3000"\n' "$(upstream "$n")"; fi
    done
    if [ -n "$names" ]; then
      echo "volumes:"
      for n in $names; do echo "  client-$n-data:"; done
    fi
  } >"$tmp"
  mv "$tmp" "$COMPOSE_CLIENTS"

  # Caddy: one site per client (HTTPS certificate fetched automatically once DNS points here).
  find "$SHARED/caddy" -name 'client-*.caddy' -delete
  for n in $names; do
    cat >"$SHARED/caddy/client-$n.caddy" <<EOF
$n.$ROOT_DOMAIN {
	encode gzip
	header -Server
	request_body {
		max_size 400MB
	}
	# The owner's control API is only for the private Docker network.
	respond /internal/* 404
	reverse_proxy $(upstream "$n")
}
EOF
  done

  # The main dashboard's Clients page: where each client lives inside the Docker network, and its control key.
  local cj="[" csep=""
  for n in $names; do
    cj="$cj$csep{\"name\":\"$n\",\"url\":\"https://$n.$ROOT_DOMAIN\",\"internal\":\"http://client-$n:3000\",\"ig\":\"$(envget "$CLIENTS_DIR/$n/.env" IG_ACCOUNT_LOCK | tr -cd 'A-Za-z0-9._,-')\",\"secret\":\"$(envget "$CLIENTS_DIR/$n/.env" CONTROL_SECRET | tr -cd 'A-Za-z0-9')\"}"
    csep=","
  done
  ( umask 022; printf '%s]\n' "$cj" >"$SHARED/clients.json.tmp" )
  mv "$SHARED/clients.json.tmp" "$SHARED/clients.json"

  # The main instance passes Meta's webhooks on to these.
  local json="[" sep=""
  for n in $names; do json="$json$sep\"http://client-$n:3000\""; sep=","; done
  printf '%s]\n' "$json" >"$SHARED/forward.json.tmp"
  mv "$SHARED/forward.json.tmp" "$SHARED/forward.json"
}

host_caddy() { # copy the client sites next to the host's Caddyfile and load them; a bad config is never loaded
  local main="$CADDY_ETC/Caddyfile" line="import $CADDY_ETC/clients/*.caddy" added=0
  [ -f "$main" ] || die "no $main (set CADDY_HOST_DIR in .env to the folder of your Caddyfile)"
  sudo -n mkdir -p "$CADDY_ETC/clients"
  sudo -n find "$CADDY_ETC/clients" -name 'client-*.caddy' -delete
  sudo -n cp "$SHARED"/caddy/*.caddy "$CADDY_ETC/clients/"
  sudo -n chmod -R a+rX "$CADDY_ETC/clients"
  if ! sudo -n grep -qF "$line" "$main"; then
    printf '\n# Autopilot client subdomains (scripts/client.sh)\n%s\n' "$line" | sudo -n tee -a "$main" >/dev/null
    added=1
  fi
  if ! sudo -n caddy validate --config "$main" --adapter caddyfile >/dev/null 2>&1; then
    if [ "$added" = 1 ]; then sudo -n sed -i "\\#^import $CADDY_ETC/clients/#d; /^# Autopilot client subdomains/d" "$main"; fi
    die "Caddy did not accept the new site, so nothing was reloaded. Check: sudo caddy validate --config $main"
  fi
  sudo -n systemctl reload caddy
}

reload_caddy() {
  if [ "$CADDY_MODE" = host ]; then host_caddy; return; fi
  dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null \
    || dc restart caddy
}

cmd="${1:-}"
case "$cmd" in
  add)
    name="${2:-}"; ig="${3:-}"; ig="${ig#@}"
    [[ "$name" =~ ^[a-z0-9][a-z0-9-]{1,30}$ ]] || die "name must be 2-31 characters: a-z, 0-9 and -, e.g. kalyanakuri"
    for r in $RESERVED; do [ "$name" = "$r" ] && die "\"$name\" is reserved, pick another name"; done
    [ -n "$ig" ] || die "usage: scripts/client.sh add <name> <instagram_username>"
    [[ "$ig" =~ ^[A-Za-z0-9._,-]+$ ]] || die "that is not an Instagram username: $ig"
    if [ -n "$TRIAL" ]; then
      [[ "$TRIAL" =~ ^[0-9]{1,3}$ ]] && [ "$((10#$TRIAL))" -ge 1 ] || die "--trial needs a number of days, e.g. --trial 14"
      TRIAL="$((10#$TRIAL))"
      TRIAL_APPS="${TRIAL_APPS:-dm}"
      [[ "$TRIAL_APPS" =~ ^[a-z,]+$ ]] || die "--apps is a list like dm,scheduler"
    fi
    if [ -n "$EMAIL" ]; then [[ "$EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || die "that is not an email address: $EMAIL"; fi
    if [ -n "$REQUEST" ]; then [[ "$REQUEST" =~ ^[0-9]+$ ]] || die "--request needs a number"; fi
    if [ -f "$CLIENTS_DIR/$name/.env" ]; then
      # A trial setup that stopped halfway is finished instead of refused; anything else is someone's existing instance.
      { [ -n "$REQUEST" ] && [ "$(envget "$CLIENTS_DIR/$name/.env" TRIAL_REQUEST_ID)" = "$REQUEST" ]; } \
        || die "client \"$name\" already exists (scripts/client.sh password $name)"
      pw="$(envget "$CLIENTS_DIR/$name/.env" ADMIN_PASSWORD)"
    else
    mkdir -p "$CLIENTS_DIR/$name"
    pw="$(rand 20)"
    ( umask 077; cat >"$CLIENTS_DIR/$name/.env" <<EOF
# Client: $name (Instagram @$ig), created $(date -u +%Y-%m-%d)
CLIENT_NAME=$name
BASE_URL=https://$name.$ROOT_DOMAIN
ADMIN_PASSWORD=$pw
SESSION_SECRET=$(rand 48)
IG_ACCOUNT_LOCK=$ig
WEBHOOK_CALLBACK_URL=$MAIN_URL/webhook
WEBHOOK_VERIFY_TOKEN=$(envget .env WEBHOOK_VERIFY_TOKEN)
META_APP_ID=$(envget .env META_APP_ID)
META_APP_SECRET=$(envget .env META_APP_SECRET)
META_CONFIG_ID=$(envget .env META_CONFIG_ID)
GRAPH_VERSION=$(envget .env GRAPH_VERSION)
CONTROL_SECRET=$(rand 48)
EOF
    # LinkedIn app and AI key: the client's LinkedIn scheduler uses yours unless they set their own in its Settings.
    # Google OAuth client and Resend: shared too. Google sign-in stays off for the client until you add
    # GOOGLE_ALLOWED_EMAILS (and ALERT_EMAIL for their alerts) to clients/<name>/.env and register
    # https://<name>.<domain>/auth/google/callback as a redirect URI on the Google OAuth client.
    # A trial does not get the AI key: that would spend your Anthropic credit on someone who is not paying yet.
    ai=ANTHROPIC_API_KEY; [ -n "$TRIAL" ] && ai=""
    for k in FB_CONFIG_ID LINKEDIN_CLIENT_ID LINKEDIN_CLIENT_SECRET LINKEDIN_VERSION $ai GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET RESEND_API_KEY MAIL_FROM MAIL_REPLY_TO; do
      v="$(envget .env "$k")"; if [ -n "$v" ]; then printf '%s=%s\n' "$k" "$v" >>"$CLIENTS_DIR/$name/.env"; fi
    done
    {
      if [ -n "$EMAIL" ]; then echo "ALERT_EMAIL=$EMAIL"; fi
      if [ -n "$TRIAL" ]; then
        contact="$(envget .env TRIAL_CONTACT)"; contact="${contact:-$(envget .env MAIL_REPLY_TO)}"
        echo "TRIAL_LENGTH_DAYS=$TRIAL"
        echo "TRIAL_APPS=$TRIAL_APPS"
        echo "TRIAL_CONTACT=${contact:-hello@zealcoder.in}"
      fi
      if [ -n "$REQUEST" ]; then echo "TRIAL_REQUEST_ID=$REQUEST"; fi
    } >>"$CLIENTS_DIR/$name/.env"
    )
    fi
    generate
    if [ "$NO_START" = 0 ]; then
      docker image inspect insta-app:latest >/dev/null 2>&1 || dc build app
      dc up -d app "client-$name"   # app restarts only if its config changed
      reload_caddy
    fi
    cat <<EOF

Client "$name" is ready.
  Dashboard : https://$name.$ROOT_DOMAIN
  Password  : $pw
  Instagram : @$ig (only this account can be connected here)
  Tools     : $([ -n "$TRIAL" ] && echo "$TRIAL_APPS, free trial for $TRIAL days" || echo "all on"). Switch them per client on $MAIN_URL/clients

Next:
  1. Client: Meta Business Settings -> Partners -> share the Instagram account @$ig with your business portfolio,
     and turn on "Allow access to messages" in the Instagram app.
  2. You: assign @$ig to your system user, open the dashboard above, Connect with Instagram (or paste the
     system user token on Overview). Webhooks need no change in Meta.
  3. If you use "Connect with Instagram", add https://$name.$ROOT_DOMAIN/auth/instagram/callback to the
     Meta app's Valid OAuth Redirect URIs once.
  4. LinkedIn: add https://$name.$ROOT_DOMAIN/linkedin/auth/linkedin/callback to your LinkedIn app's redirect URLs.
     Facebook Pages: add https://$name.$ROOT_DOMAIN/facebook/auth/callback to the Meta app's Valid OAuth Redirect URIs.
     WhatsApp: the client's number must be in your Meta app; its webhooks are passed on like Instagram's.
EOF
    ;;
  trials)
    # Called every minute by cron after --install. The app only records your approval; creating containers stays here, on
    # the server, so the web app never gets access to Docker.
    job="cd '$PWD' && flock -n '$CLIENTS_DIR/.trials.lock' scripts/client.sh trials >>'$CLIENTS_DIR/trials.log' 2>&1 # autopilot-trials"
    case "${2:-}" in
      --install | --uninstall)
        command -v crontab >/dev/null || die "crontab is not installed (sudo apt install cron)"
        mkdir -p "$CLIENTS_DIR"
        rest="$(crontab -l 2>/dev/null | grep -v '# autopilot-trials$' || true)"
        if [ "$2" = --install ]; then
          printf '%s\n' "${rest:+$rest
}* * * * * $job" | crontab -
          echo "Done. Approved trials are now set up within a minute. Log: $CLIENTS_DIR/trials.log"
        else
          printf '%s' "${rest:+$rest
}" | crontab -
          echo "Automatic trial setup is off."
        fi
        exit 0 ;;
      "") ;;
      *) die "usage: scripts/client.sh trials [--install|--uninstall]" ;;
    esac
    cli() { dc exec -T -u node app node dist/trialcli.js "$@"; }
    for _ in 1 2 3 4 5; do # a few per run
      row="$(cli next </dev/null)" || die "could not ask the main app for approved trials"
      [ -n "$row" ] || break
      IFS=$'\t' read -r id name ig email days apps <<<"$row"
      echo "$(date -u +%FT%TZ) setting up $name (@$ig)"
      if ! out="$(bash "$0" add "$name" "$ig" --trial "$days" --apps "$apps" --email "$email" --request "$id" 2>&1 </dev/null)"; then
        printf '%s' "$out" | tail -c 300 | cli failed "$id"
        echo "  failed"; continue
      fi
      # Only email a link that opens: DNS and the HTTPS certificate have to work first.
      url="https://$name.$ROOT_DOMAIN"; ok=0
      for _ in $(seq 1 "${TRIAL_WAIT_TRIES:-24}"); do
        if curl -fsS -m 5 -o /dev/null "$url/healthz" 2>/dev/null; then ok=1; break; fi
        sleep "${TRIAL_WAIT_SLEEP:-5}"
      done
      if [ "$ok" = 0 ]; then
        printf '%s' "$url does not open yet. Check that the DNS record *.$ROOT_DOMAIN points at this server, then try again." | cli failed "$id"
        echo "  not reachable"; continue
      fi
      envget "$CLIENTS_DIR/$name/.env" ADMIN_PASSWORD | cli ready "$id" "$url"
      echo "  ready: $url"
    done
    # Accounts whose owner deleted them a week ago (Account page). The app asks the instance itself before naming it.
    gone="$(cli due-deletion </dev/null)" || die "could not ask the main app for deleted accounts"
    if [ -n "$gone" ]; then
      [[ "$gone" =~ ^[a-z0-9][a-z0-9-]{1,30}$ ]] || die "not a client name: $gone"
      echo "$(date -u +%FT%TZ) deleting $gone, asked for by its owner"
      bash "$0" remove "$gone" --purge </dev/null
      cli deleted "$gone" </dev/null
    fi
    ;;
  remove)
    name="${2:-}"
    [ -f "$CLIENTS_DIR/$name/.env" ] || die "no client \"$name\""
    purge=0; [ "${3:-}" = "--purge" ] && purge=1
    if [ "$NO_START" = 0 ]; then
      # Docker knows the volume's real name; the folder name is only the usual one.
      vol=""; cid="$(dc ps -aq "client-$name" 2>/dev/null | head -1 || true)"
      if [ -n "$cid" ]; then vol="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$cid" 2>/dev/null || true)"; fi
      dc rm -sf "client-$name" >/dev/null || true
      if [ "$purge" = 1 ]; then
        vol="${vol:-${COMPOSE_PROJECT_NAME:-$(basename "$PWD" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9_-')}_client-$name-data}"
        # Before the client is forgotten here, so that a failure can be tried again.
        if docker volume inspect "$vol" >/dev/null 2>&1; then docker volume rm "$vol" >/dev/null || { dc up -d "client-$name" >/dev/null 2>&1 || true; die "could not delete the data volume $vol"; }
        else echo "note: there is no data volume $vol"; fi
      fi
    fi
    rm -rf "${CLIENTS_DIR:?}/$name"
    generate
    if [ "$NO_START" = 0 ]; then
      reload_caddy
    fi
    echo "Client \"$name\" removed.$([ "$purge" = 1 ] && echo ' Its data was deleted.' || echo ' Its data volume was kept (add --purge to delete it).')"
    ;;
  list)
    names="$(clients)"
    [ -n "$names" ] || { echo "No clients yet. Add one: scripts/client.sh add <name> <instagram_username>"; exit 0; }
    for n in $names; do
      printf '%-20s https://%s.%s   @%s\n' "$n" "$n" "$ROOT_DOMAIN" "$(envget "$CLIENTS_DIR/$n/.env" IG_ACCOUNT_LOCK)"
    done
    ;;
  password)
    name="${2:-}"
    [ -f "$CLIENTS_DIR/$name/.env" ] || die "no client \"$name\""
    envget "$CLIENTS_DIR/$name/.env" ADMIN_PASSWORD
    ;;
  sync)
    generate
    if [ "$NO_START" = 0 ]; then dc up -d --remove-orphans; reload_caddy; fi
    echo "Synced $(clients | wc -w | tr -d ' ') client(s)."
    ;;
  *)
    sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
