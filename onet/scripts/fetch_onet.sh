#!/usr/bin/env bash
# Fetch the O*NET 31.0 database (U.S. Department of Labor, CC BY 4.0) and
# refuse it unless it is byte-identical to the release this analysis used.
set -euo pipefail
RAW="$(cd "$(dirname "$0")/.." && pwd)/data/raw"
SHA=55033fc68b4c13ec23e7f74dc6378660f6e854e75d55d6e333ae0a761d3987cd
mkdir -p "$RAW" && cd "$RAW"
curl -sS -o db_31_0_csv.zip https://www.onetcenter.org/dl_files/database/db_31_0_csv.zip
echo "$SHA  db_31_0_csv.zip" | shasum -a 256 -c -
unzip -q -o db_31_0_csv.zip
echo "O*NET 31.0 ready in $RAW/db_31_0_csv"
