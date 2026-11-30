#!/bin/bash
# Aircraft Profiling API CRUD verification
set -e
BASE=http://localhost:3000/api/aircraft-profiles
AUTH='-H "x-user-role:ADMIN" -H "x-username:admin.admin"'
HDR=(-H "Content-Type: application/json" -H "x-user-role:ADMIN" -H "x-username:admin.admin")

echo "=== 1. GET initial (auth) ==="
curl -s -m 10 "${HDR[@]}" $BASE | head -c 300; echo

echo "=== 2. POST 77W LHE-RUH (screenshot config) ==="
curl -s -m 10 -X POST "${HDR[@]}" $BASE -d '{
  "code": "77W", "name": "Boeing 777-300", "iataCode": "W", "category": "PASSENGER",
  "carrierCode": "SQX", "registration": "", "origin": "LHE", "destination": "RUH",
  "effectiveFrom": "2026-09-17T17:45:00.000Z",
  "defaultWeightKg": 15000, "defaultVolumeM3": 80,
  "freeSaleWeightKg": 100, "freeSaleVolumeM3": 1,
  "ffrWeightKg": 15000, "ffrVolumeM3": 80,
  "maxPayloadKg": 67440, "maxVolumeM3": 405,
  "overbookWeightPct": 5, "overbookVolumePct": 5,
  "allowedUldTypes": ["AKE","PMC","PAG"],
  "positions": [
    {"deck":"LOWER","name":"11P","uldType":"AKE","maxWeightKg":1588,"maxVolumeM3":4.3},
    {"deck":"LOWER","name":"21P","uldType":"PMC","maxWeightKg":6804,"maxVolumeM3":11.5}
  ]
}' | python3 -c "import json,sys; d=json.load(sys.stdin); p=d.get('profile',d); print(json.dumps({'id':p.get('id'),'code':p.get('code'),'lane':f\"{p.get('origin')}-{p.get('destination')}\",'positions':len(p.get('positions',[]))}))" > /tmp/prof77w.json
cat /tmp/prof77w.json
PID=$(python3 -c "import json; print(json.load(open('/tmp/prof77w.json'))['id'])")

echo "=== 3. POST duplicate -> expect 409 ==="
curl -s -o /tmp/dupe.json -w "%{http_code}\n" -m 10 -X POST "${HDR[@]}" $BASE -d '{"code":"77W","name":"Boeing 777-300 dup","category":"PASSENGER","origin":"LHE","destination":"RUH"}'
head -c 200 /tmp/dupe.json; echo

echo "=== 4. POST invalid station -> expect 422 ==="
curl -s -o /tmp/inv.json -w "%{http_code}\n" -m 10 -X POST "${HDR[@]}" $BASE -d '{"code":"77X","name":"Bad station","origin":"LAHORE"}'
head -c 200 /tmp/inv.json; echo

echo "=== 5. POST as AGENT -> expect 403 ==="
curl -s -o /tmp/agent.json -w "%{http_code}\n" -m 10 -X POST -H "Content-Type: application/json" -H "x-user-role:AGENT" -H "x-username:agent.alnoor" $BASE -d '{"code":"77X","name":"Agent cannot create"}'
head -c 200 /tmp/agent.json; echo

echo "=== 6. GET as AGENT -> expect 200 (view allowed) ==="
curl -s -o /dev/null -w "%{http_code}\n" -m 10 -H "x-user-role:AGENT" -H "x-username:agent.alnoor" $BASE

echo "=== 7. PATCH update (rename + position replace) ==="
curl -s -m 10 -X PATCH "${HDR[@]}" $BASE/$PID -d '{
  "code": "77W", "name": "Boeing 777-300 (updated)", "iataCode": "W", "category": "PASSENGER",
  "origin": "LHE", "destination": "RUH", "effectiveFrom": "2026-09-17T17:45:00.000Z",
  "defaultWeightKg": 15500, "defaultVolumeM3": 82,
  "freeSaleWeightKg": 100, "freeSaleVolumeM3": 1,
  "ffrWeightKg": 15000, "ffrVolumeM3": 80,
  "maxPayloadKg": 67440, "maxVolumeM3": 405,
  "overbookWeightPct": 5, "overbookVolumePct": 5,
  "allowedUldTypes": ["AKE","PMC"],
  "positions": [{"deck":"LOWER","name":"31L","uldType":"PAG"}]
}' | python3 -c "import json,sys; p=json.load(sys.stdin)['profile']; print('name:',p['name'],'| default:',p['defaultWeightKg'],'| positions:',[x['name'] for x in p['positions']])"

echo "=== 8. POST B738 type-wide (no route) ==="
curl -s -m 10 -X POST "${HDR[@]}" $BASE -d '{
  "code":"B738","name":"Boeing 737-800BCF Freighter","iataCode":"F","category":"CARGO","carrierCode":"SQX",
  "defaultWeightKg":18000,"defaultVolumeM3":95,"freeSaleWeightKg":5000,"freeSaleVolumeM3":35,
  "maxPayloadKg":23000,"maxVolumeM3":130,
  "allowedUldTypes":["AKE","PMC","PAG"],
  "positions":[{"deck":"MAIN","name":"M1","uldType":"PMC","maxWeightKg":6804},{"deck":"MAIN","name":"M2","uldType":"PMC","maxWeightKg":6804}]
}' | python3 -c "import json,sys; p=json.load(sys.stdin)['profile']; print('code:',p['code'],'| route:',p['origin'],p['destination'],'| positions:',len(p['positions']))" > /tmp/profb738.json
cat /tmp/profb738.json
PID2=$(python3 -c "import json; print(json.load(open('/tmp/profb738.json'))['id'])")

echo "=== 9. GET full list ==="
curl -s -m 10 "${HDR[@]}" $BASE | python3 -c "
import json,sys
d=json.load(sys.stdin)['profiles']
for p in d: print(f\"{p['code']:6} {p['category']:10} {str(p['origin'] or '-')}-{str(p['destination'] or '-'):8} default={p['defaultWeightKg']:>8} full={p['maxPayloadKg']:>7} pos={len(p['positions'])} flights={p['flightsUsingCode']}\")"

echo "=== 10. DELETE B738 test row -> recreate for demo persistence ==="
curl -s -o /dev/null -w "%{http_code}\n" -m 10 -X DELETE "${HDR[@]}" $BASE/$PID2
curl -s -o /dev/null -w "recreate: %{http_code}\n" -m 10 -X POST "${HDR[@]}" $BASE -d '{
  "code":"B738","name":"Boeing 737-800BCF Freighter","iataCode":"F","category":"CARGO","carrierCode":"SQX",
  "defaultWeightKg":18000,"defaultVolumeM3":95,"freeSaleWeightKg":5000,"freeSaleVolumeM3":35,
  "maxPayloadKg":23000,"maxVolumeM3":130,
  "allowedUldTypes":["AKE","PMC","PAG"],
  "positions":[{"deck":"MAIN","name":"M1","uldType":"PMC","maxWeightKg":6804},{"deck":"MAIN","name":"M2","uldType":"PMC","maxWeightKg":6804}]
}'

echo "=== 11. Restore 77W original values (undo test PATCH) ==="
curl -s -o /dev/null -w "%{http_code}\n" -m 10 -X PATCH "${HDR[@]}" $BASE/$PID -d '{
  "code": "77W", "name": "Boeing 777-300", "iataCode": "W", "category": "PASSENGER",
  "carrierCode": "SQX", "origin": "LHE", "destination": "RUH", "effectiveFrom": "2026-09-17T17:45:00.000Z",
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

echo "=== 12. Audit log entries ==="
cd /home/z/my-project && bun -e "
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const logs = await db.auditLog.findMany({ where: { entity: 'AircraftProfile' }, orderBy: { createdAt: 'desc' }, take: 6 })
for (const l of logs) console.log(l.action, l.entityId?.slice(0,10), l.detail?.slice(0,80))
process.exit(0)
"
