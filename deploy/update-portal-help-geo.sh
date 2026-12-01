#!/usr/bin/env bash
set -euo pipefail

state=${STATE_DIRECTORY:-/var/lib/kt-portal-help-geo}
month=$(date -u +%Y-%m)
prior=$(date -u -d "$(date -u +%Y-%m-01) -1 day" +%Y-%m)
current=$(cat "$state/edition" 2>/dev/null || true)
if [[ "$current" == "$month" && -s "$state/country.mmdb" ]]; then exit 0; fi

staging=$(mktemp -d "$state/.country.XXXXXXXX")
trap 'rm -rf -- "$staging"' EXIT
for edition in "$month" "$prior"; do
    if [[ "$current" == "$edition" && -s "$state/country.mmdb" ]]; then exit 0; fi
    url="https://download.db-ip.com/free/dbip-country-lite-$edition.mmdb.gz"
    if ! curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
        --connect-timeout 10 --max-time 120 --retry 2 --max-filesize 33554432 "$url" -o "$staging/country.gz"; then
        continue
    fi
    (ulimit -f 131072; gzip -dc -- "$staging/country.gz" > "$staging/country.mmdb")
    node - "$staging/country.mmdb" <<'NODE'
const { readFileSync } = require('node:fs');
const { Reader } = require('mmdb-lib');
const { metadata } = new Reader(readFileSync(process.argv[2]));
const age = Date.now() - metadata.buildEpoch.getTime();
if (!/^DBIP-Country-Lite$/i.test(metadata.databaseType) || metadata.binaryFormatMajorVersion !== 2 ||
    metadata.ipVersion !== 6 || !Number.isFinite(age) || age < 0 || age > 45 * 86400000) {
  throw Error('Invalid or stale DB-IP Country Lite edition');
}
NODE
    chmod 0644 "$staging/country.mmdb"
    mv -f -- "$staging/country.mmdb" "$state/country.mmdb"
    printf '%s\n' "$edition" > "$staging/edition"
    mv -f -- "$staging/edition" "$state/edition"
    echo "Installed DB-IP Country Lite $edition"
    exit 0
done
echo "No usable DB-IP Country Lite edition available" >&2
exit 1
