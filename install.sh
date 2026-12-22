#!/bin/bash
# install.sh [HIERARCHY_FILE]: installs the checked-out commit as a service of the user, or updates it.
# HIERARCHY_FILE is copied only if there is none yet. Tests set AGENT_SHOP_UNIT, AGENT_SHOP_PORT and AGENT_SHOP_HOME.
set -euo pipefail
UNIT=${AGENT_SHOP_UNIT:-agent-shop} PORT=${AGENT_SHOP_PORT:-9000} SHOP_HOME=${AGENT_SHOP_HOME:-$HOME/.local/share/agent-shop}
UNITS=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
HIERARCHY_FILE=${1:+$(realpath -e "$1")}
APP=$SHOP_HOME/app
cd "$(dirname "$(readlink -f "$0")")"

refuse() { echo "$1" >&2; exit 1; }
[[ $SHOP_HOME == /* ]] || refuse "AGENT_SHOP_HOME must be an absolute path, not $SHOP_HOME."
[[ ! -L $APP && ( ! -e $APP || -f $APP/COMMIT ) ]] || refuse "$APP wasn't put there by this script; nothing is changed."

mkdir -p -m 700 "$SHOP_HOME"
NEW=$(mktemp -d "$SHOP_HOME/app.XXXXXX")
git archive HEAD | tar -x -C "$NEW"
git rev-parse HEAD > "$NEW/COMMIT"
[ -e "$SHOP_HOME/settings.json" ] || echo '{"chat": false, "buttons": false}' > "$SHOP_HOME/settings.json"
if [ ! -e "$SHOP_HOME/hierarchy.json" ]; then
    if [ -n "$HIERARCHY_FILE" ]; then cp "$HIERARCHY_FILE" "$SHOP_HOME/hierarchy.json"; else echo '{"teamsFolder": null, "teams": {}, "parents": {}}' > "$SHOP_HOME/hierarchy.json"; fi
fi

rm -rf "$APP"
mv "$NEW" "$APP"
mkdir -p "$UNITS"
sed "s|@HOME@|$SHOP_HOME|g; s|@PORT@|$PORT|g" systemd/agent-shop.service > "$UNITS/$UNIT.service"
systemctl --user daemon-reload
systemctl --user enable --quiet "$UNIT.service"
systemctl --user restart "$UNIT.service"

for _ in $(seq 30); do
    pid=$(systemctl --user show -P MainPID "$UNIT.service")
    # The answer must come from this unit's own process.
    if [[ $(ss -ltnpH "sport = :$PORT") == *"pid=$pid,"* && $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/") == 200 ]]; then
        echo "$UNIT runs commit $(git log -1 --format='%h (%s)') at http://127.0.0.1:$PORT"
        exit
    fi
    sleep 1
done
echo "$UNIT doesn't show its page after half a minute; its log:" >&2
journalctl --user -u "$UNIT.service" -n 20 --no-pager >&2
exit 1
