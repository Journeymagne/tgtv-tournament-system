#!/usr/bin/env bash
set -euo pipefail

# Run on the Dutch edge from an extracted, versioned release.
release=$(realpath -- "${1:?Provide the extracted release directory}")
[[ "$(id -u)" == 0 && "$release" =~ ^/opt/kt-portal-help/releases/[0-9a-f]{40}$ ]]
[[ -f "$release/services/portal-help-inference/server.js" && -f "$release/src/portal-help/grant.js" ]]
[[ -s /etc/kt-portal-help/grant.env ]]
base=/opt/kt-portal-help
config=/etc/nginx/conf.d/killteamcompanion.conf
[[ -f "$config" && ! -L "$config" ]]

npm ci --prefix "$release/services/portal-help-inference" --omit=dev --ignore-scripts --no-audit --no-fund
install -d -m 0700 /etc/kt-portal-help
install -m 0644 "$release/deploy/portal-help-model.nginx" /etc/kt-portal-help/portal-help-model.nginx
for unit in kt-portal-help.service kt-portal-help-geo.service kt-portal-help-geo.timer kt-portal-help-key.service kt-portal-help-key.path; do
    install -m 0644 "$release/deploy/$unit" "/etc/systemd/system/$unit"
done

previous=$(readlink -f "$base/current" 2>/dev/null || true)
staging=$(mktemp -d "$base/.activate.XXXXXXXX")
cp -p -- "$config" "$staging/site.before"
rollback() {
    if ! cmp -s "$config" "$staging/site.before"; then
        cp -p -- "$staging/site.before" "$config"
        nginx -t && systemctl reload nginx
    fi
    if [[ -d "$previous" && "$previous" != "$release" ]]; then
        ln -s "$previous" "$staging/previous"
        mv -Tf "$staging/previous" "$base/current"
        systemctl try-restart kt-portal-help.service
    fi
}
trap 'rm -rf -- "$staging"' EXIT
trap rollback ERR
ln -s "$release" "$staging/current"
mv -Tf "$staging/current" "$base/current"
systemctl daemon-reload
systemctl start kt-portal-help-geo.service
systemctl restart kt-portal-help.service
for i in {1..15}; do
    if curl -fsS --max-time 2 -o /dev/null http://127.0.0.1:3049/portal-model/access; then break; fi
    sleep 1
done
curl -fsS --max-time 2 -o /dev/null http://127.0.0.1:3049/portal-model/access

python3 - "$config" <<'PY'
import pathlib, re, sys
path = pathlib.Path(sys.argv[1])
text = path.read_text()
include = "    include /etc/kt-portal-help/portal-help-model.nginx;"
if include not in text:
    # The other two server blocks handle HTTP and the www redirect.
    pattern = r"(?m)^(    location / \{\s*\n[ \t]+proxy_pass https://193\.19\.118\.183;)"
    result, count = re.subn(pattern, lambda m: include + "\n\n" + m.group(1), text)
    if count != 1:
        raise SystemExit("Locate the primary killteamcompanion.com HTTPS location before installing")
    path.write_text(result)
PY
nginx -t
systemctl reload nginx
systemctl enable --now kt-portal-help-geo.timer kt-portal-help-key.path
systemctl enable kt-portal-help.service
systemctl is-active kt-portal-help.service kt-portal-help-geo.timer kt-portal-help-key.path nginx
