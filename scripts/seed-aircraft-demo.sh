#!/bin/bash
# Finalize demo state: recreate clean 77W + B738 profiles, show list + audit
set -e
BASE=http://localhost:3000/api/aircraft-profiles
HDR=(-H "Content-Type: application/json" -H "x-user-role:ADMIN" -H "x-username:admin.admin")

echo "=== current list (grab ids) ==="
curl -s -m 10 "${HDR[@]}" $BASE > /tmp/list.json
python3 - <<'EOF'
import json
d = json.load(open('/tmp/list.json'))['profiles']
for p in d:
    print(p['id'], p['code'], f"{p['origin']}-{p['destination']}")
with open('/tmp/ids.txt', 'w') as f:
    for p in d:
        f.write(p['id'] + '\n')
EOF

echo "=== delete existing rows (clean slate for demo data) ==="
while read -r id; do
  curl -s -o /dev/null -w "delete $id: %{http_code}\n" -m 10 -X DELETE "${HDR[@]}" "$BASE/$id"
done < /tmp/ids.txt

echo "=== recreate 77W LHE-RUH (screenshot config, 7 deck positions) ==="
curl -s -o /tmp/p1.json -w "%{http_code}\n" -m 10 -X POST "${HDR[@]}" $BASE -d '{
  "code": "77W", "name": "Boeing 777-300", "iataCode": "W", "category": "PASSENGER",
  "carrierCode": "SQX", "origin": "LHE", "destination": "RUH",
  "effectiveFrom": "2026-09-17T17:45:00.000Z",
  "defaultWeightKg": 15000, "defaultVolumeM3": 80,
  "freeSaleWeightKg": 100, "freeSaleVolumeM3": 1,
  "ffrWeightKg": 15000, "ffrVolumeM3": 80,
  "maxPayloadKg": 67440, "maxVolumeM3": 405,
  "overbookWeightPct": 5, "overbookVolumePct": 5,
  "allowedUldTypes": ["AKE","PMC","PAG"],
  "positions": [
    {"deck":"LOWER","name":"11P","uldType":"AKE","maxWeightKg":1588,"maxVolumeM3":4.3},
    {"deck":"LOWER","name":"12P","uldType":"AKE","maxWeightKg":1588,"maxVolumeM3":4.3},
    {"deck":"LOWER","name":"21P","uldType":"PMC","maxWeightKg":6804,"maxVolumeM3":11.5},
    {"deck":"LOWER","name":"22P","uldType":"PMC","maxWeightKg":6804,"maxVolumeM3":11.5},
    {"deck":"LOWER","name":"31P","uldType":"PAG","maxWeightKg":6033,"maxVolumeM3":9.8},
    {"deck":"LOWER","name":"41L","uldType":"AKE","maxWeightKg":1588,"maxVolumeM3":4.3},
    {"deck":"LOWER","name":"41R","uldType":"AKE","maxWeightKg":1588,"maxVolumeM3":4.3}
  ]
}'
python3 -c "import json; p=json.load(open('/tmp/p1.json'))['profile']; print('created', p['code'], p['origin'], '-', p['destination'], '| positions:', len(p['positions']))"

echo "=== recreate B738 type-wide freighter ==="
curl -s -o /tmp/p2.json -w "%{http_code}\n" -m 10 -X POST "${HDR[@]}" $BASE -d '{
  "code":"B738","name":"Boeing 737-800BCF Freighter","iataCode":"F","category":"CARGO","carrierCode":"SQX",
  "defaultWeightKg":18000,"defaultVolumeM3":95,"freeSaleWeightKg":5000,"freeSaleVolumeM3":35,
  "maxPayloadKg":23000,"maxVolumeM3":130,
  "allowedUldTypes":["AKE","PMC","PAG"],
  "positions":[{"deck":"MAIN","name":"M1","uldType":"PMC","maxWeightKg":6804},{"deck":"MAIN","name":"M2","uldType":"PMC","maxWeightKg":6804}]
}'
python3 -c "import json; p=json.load(open('/tmp/p2.json'))['profile']; print('created', p['code'], '| positions:', len(p['positions']))"

echo "=== final list ==="
curl -s -m 10 "${HDR[@]}" $BASE | python3 -c "
import json,sys
for p in json.load(sys.stdin)['profiles']:
    print(f\"{p['code']:6} {p['category']:10} {str(p['origin'] or '-'):4}-{str(p['destination'] or '-'):4} default={p['defaultWeightKg']:>6}/{p['defaultVolumeM3']:<6} full={p['maxPayloadKg']:>6}/{p['maxVolumeM3']:<6} pos={len(p['positions'])} flights={p['flightsUsingCode']}\")"

echo "=== audit log (last 8 aircraft-profile entries) ==="
cd /home/z/my-project && bun -e "
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const logs = await db.auditLog.findMany({ where: { entity: 'AircraftProfile' }, orderBy: { createdAt: 'desc' }, take: 8 })
for (const l of logs) console.log(l.action.padEnd(26), (l.entityId ?? '').slice(0, 12), (l.detail ?? '').slice(0, 70))
process.exit(0)
"
