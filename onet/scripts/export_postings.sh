#!/usr/bin/env bash
# Export every posting with the ESCO skills the observatory ACTUALLY stored for
# it. The comparison uses the deployed extraction as-is, never a re-run, so it
# measures what the dashboard shows rather than what the code might produce.
set -euo pipefail
DB="${DATABASE_URL:-postgresql://adisheshravishankar@localhost:5433/africa_skills}"
OUT="$(cd "$(dirname "$0")/.." && pwd)/data"
mkdir -p "$OUT"
psql "$DB" -c "\copy (
  SELECT j.id, j.title, j.company, j.country, j.source, coalesce(j.technologies,'') AS technologies,
         coalesce(string_agg(s.name, '|' ORDER BY s.name), '') AS esco_skills
  FROM \"Job\" j
  LEFT JOIN \"JobSkill\" js ON js.\"jobId\" = j.id
  LEFT JOIN \"Skill\" s ON s.id = js.\"skillId\"
  GROUP BY j.id ORDER BY j.id
) TO '$OUT/postings.csv' WITH CSV HEADER"
# Counted by a CSV parser, not `wc -l`: some titles contain line breaks, so the
# line count overstates the rows (10,542 lines for 10,512 postings).
python3 -c "import csv,sys; print('wrote', sys.argv[1], sum(1 for _ in csv.DictReader(open(sys.argv[1]))), 'postings')" "$OUT/postings.csv"
