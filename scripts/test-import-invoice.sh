#!/bin/bash
# Import Check + General Invoice API verification
BASE=http://localhost:3000
ADM=(-H "Content-Type: application/json" -H "x-user-role:ADMIN" -H "x-username:admin.admin")
GHA=(-H "Content-Type: application/json" -H "x-user-role:GHA" -H "x-username:gha.lhe")

echo "=== 1. GET import-check flights ==="
curl -s -m 15 "${ADM[@]}" $BASE/api/import-check > /tmp/ic-flights.json
python3 - <<'EOF'
import json
d = json.load(open('/tmp/ic-flights.json'))['flights']
print(f"{len(d)} candidate flights:")
for f in d[:5]: print(f"  {f['flightNo']} {f['origin']}-{f['destination']} {f['status']} ulds={f['uldCount']}")
with open('/tmp/fid.txt','w') as o:
    tgt = [f for f in d if f['uldCount'] > 0]
    o.write(tgt[0]['id'] if tgt else '')
EOF
FID=$(cat /tmp/fid.txt)

echo "=== 2. GET breakdown for flight ==="
curl -s -m 15 "${ADM[@]}" "$BASE/api/import-check?flightId=$FID" > /tmp/ic-bd.json
python3 - <<'EOF'
import json
d = json.load(open('/tmp/ic-bd.json'))
print("flight:", d['flight']['flightNo'], d['flight']['status'])
open_rows = []
for u in d['ulds']:
    print(f"  ULD {u['uldCode']} pos={u['position']} rows={len(u['shipments'])}")
    for s in u['shipments']:
        print(f"    {s['awbNumber']} man={s['manPieces']} rcv={s['rcvPieces']} status={s['importStatus']} nat={s['natureGoods']}")
        if s['importStatus'] == 'OPEN' and s['awbNumber']:
            open_rows.append((s['id'], s['awbNumber'], s['manPieces'], s['manWeightKg']))
with open('/tmp/row.txt','w') as o:
    if open_rows:
        o.write(f"{open_rows[0][0]}|{open_rows[0][2]}|{open_rows[0][3]}")
EOF
ROW=$(cat /tmp/row.txt)
RID=$(echo $ROW | cut -d'|' -f1); MANP=$(echo $ROW | cut -d'|' -f2); MANW=$(echo $ROW | cut -d'|' -f3)
echo "receive target: $RID (manifested $MANP pcs / $MANW kg)"

echo "=== 3. POST receive MATCH (as GHA) ==="
curl -s -m 15 -X POST "${GHA[@]}" $BASE/api/import-check -d "{\"uldAssignmentId\":\"$RID\",\"receivedPieces\":$MANP,\"receivedWeightKg\":$MANW,\"remarks\":\"seal intact\"}" | python3 -c "import json,sys; d=json.load(sys.stdin); print('importStatus:',d['importStatus'],'| fsu:',d['fsuPosted'],'| discrepancy:',d['discrepancy'])"

echo "=== 4. POST re-receive same row -> expect 409 ==="
curl -s -o /tmp/rr.json -w "%{http_code}\n" -m 15 -X POST "${GHA[@]}" $BASE/api/import-check -d "{\"uldAssignmentId\":\"$RID\",\"receivedPieces\":$MANP,\"receivedWeightKg\":$MANW}"
head -c 150 /tmp/rr.json; echo

echo "=== 5. POST receive SHORT mismatch (next OPEN row) ==="
python3 - <<'EOF'
import json
d = json.load(open('/tmp/ic-bd.json'))
for u in d['ulds']:
    for s in u['shipments']:
        if s['importStatus'] == 'OPEN' and s['awbNumber'] and s['id'] != open(' /tmp/row.txt').read().strip().split('|')[0].strip():
            print(s['id'])
            raise SystemExit
EOF
NEXT=$(python3 - <<'EOF'
import json
d = json.load(open('/tmp/ic-bd.json'))
skip = open('/tmp/row.txt').read().split('|')[0]
for u in d['ulds']:
    for s in u['shipments']:
        if s['importStatus'] == 'OPEN' and s['awbNumber'] and s['id'] != skip:
            print(s['id']); raise SystemExit
EOF
)
curl -s -m 15 -X POST "${ADM[@]}" $BASE/api/import-check -d "{\"uldAssignmentId\":\"$NEXT\",\"receivedPieces\":1,\"receivedWeightKg\":50,\"remarks\":\"one piece missing at breakdown\"}" | python3 -c "import json,sys; d=json.load(sys.stdin); print('importStatus:',d['importStatus'],'| fsu:',d['fsuPosted'],'| discrepancy:',d['discrepancy'])"

echo "=== 6. POST as AGENT -> expect 403 ==="
curl -s -o /tmp/ag.json -w "%{http_code}\n" -m 15 -X POST -H "Content-Type: application/json" -H "x-user-role:AGENT" -H "x-username:agent.alnoor" $BASE/api/import-check -d '{"uldAssignmentId":"x","receivedPieces":1,"receivedWeightKg":1}'
head -c 120 /tmp/ag.json; echo

echo "=== 7. GET general invoices (sample totals check: 4500+500+1500-500=6000, tax5%=300, total 6300) ==="
curl -s -m 15 "${ADM[@]}" $BASE/api/general-invoices > /tmp/gi.json
python3 -c "
import json
d = json.load(open('/tmp/gi.json'))['invoices']
for i in d: print(f\"  {i['invoiceNo']} {i['invoiceType']} {i['status']} before={i['totals']['beforeTax']} tax={i['totals']['tax']} total={i['totals']['total']} {i['currency']} lines={len(i['lines'])}\")"

echo "=== 8. POST invoice -> verify totals (2000x2=4000 +500-250, tax 10% excl=F) ==="
curl -s -m 15 -X POST "${ADM[@]}" $BASE/api/general-invoices -d '{
  "station":"LHE","currency":"PKR","invoiceType":"GEN",
  "invoiceDate":"2026-11-23T10:00:00.000Z","dueDate":"2026-12-07T00:00:00.000Z",
  "awbNumber":"555-45600122","customerRef":"TEST","invoiceTo":"Test Client","excludeTax":false,"taxPct":10,
  "office":"HO",
  "lines":[
    {"product":"GHA","description":"Ground handling","quantity":2,"unitPrice":2000,"calcSign":"+","taxPct":0},
    {"product":"DOC","description":"Docs fee","quantity":1,"unitPrice":500,"calcSign":"+","taxPct":0},
    {"product":"DISC","description":"Prompt payment discount","quantity":1,"unitPrice":250,"calcSign":"-","taxPct":0}
  ]}' > /tmp/gi2.json
python3 -c "
import json
i = json.load(open('/tmp/gi2.json'))['invoice']
t = i['totals']
print(f\"  {i['invoiceNo']} before={t['beforeTax']} tax={t['tax']} total={t['total']} (expect 6250 / 625 / 6875)\")"

echo "=== 9. PATCH payment -> PAID ==="
GID=$(python3 -c "import json; print(json.load(open('/tmp/gi2.json'))['invoice']['id'])")
curl -s -m 15 -X PATCH "${ADM[@]}" $BASE/api/general-invoices/$GID -d '{"status":"PAID"}' | python3 -c "import json,sys; i=json.load(sys.stdin)['invoice']; print('  status:',i['status'],'paidAt:',bool(i['paidAt']))"

echo "=== 10. PATCH again -> expect 409 ==="
curl -s -o /tmp/pp.json -w "%{http_code}\n" -m 15 -X PATCH "${ADM[@]}" $BASE/api/general-invoices/$GID -d '{"status":"CANCELLED"}'
head -c 150 /tmp/pp.json; echo

echo "=== 11. audit entries ==="
cd /home/z/my-project && bun -e "
import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const logs = await db.auditLog.findMany({ where: { action: { in: ['IMPORT.RECEIVE','GENERAL_INVOICE.CREATE','GENERAL_INVOICE.STATUS'] } }, orderBy: { createdAt: 'desc' }, take: 6 })
for (const l of logs) console.log(' ', l.action.padEnd(24), (l.detail ?? '').slice(0, 110))
process.exit(0)
"
