#!/usr/bin/env python3
"""RE-TEST · reverse-engineering audit of the production build.
What an attacker gets from the public wire alone (no source access):
  1. every JS chunk the app ships, scanned for secrets / internals
  2. source-map availability (.map must 404)
  3. sensitive-path reachability (.env / db / prisma schema)
  4. unauthenticated API sweep (must fail closed 401/403/422)
  5. API surface reconstruction from bundle strings
"""
import json, re, sys, urllib.request, urllib.error

BASE = 'http://localhost:3000'

def get(path, headers=None, method='GET', body=None):
    req = urllib.request.Request(BASE + path, headers=headers or {}, method=method,
                                 data=body.encode() if body else None)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except Exception as e:
        return 0, {}, str(e).encode()

findings, ok = [], []

# ---- 1. collect the JS the page ships
st, hd, html = get('/')
assert st == 200, 'page down'
chunks = set(re.findall(rb'/_next/static/[^"\\]+\.js', html))
st_all, chunk_bodies = 0, []
chunk_list = list(chunks)[:40]
for c in chunk_list:
    s, _, b = get(c.decode())
    st_all += s == 200
    chunk_bodies.append(b)
print(f'[1] shipped JS chunks fetched: {st_all}/{len(chunk_list)} (HTTP 200)')

blob = b'\n'.join(chunk_bodies)
text = blob.decode('utf-8', 'ignore')

# ---- 2. secret patterns in the bundle
secret_patterns = [
    (rb'(?:password|passwd|secret|api[_-]?key|apikey|token)\s*[:=]\s*["\'][^"\']{6,}["\']', 'hardcoded secret literal'),
    (rb'BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY', 'private key material'),
    (rb'(?:AKIA|ASIA)[0-9A-Z]{16}', 'AWS access key'),
    (rb'sk-[A-Za-z0-9]{20,}', 'OpenAI-style key'),
    (rb'-----BEGIN', 'PEM block'),
]
for pat, label in secret_patterns:
    hits = re.findall(pat.decode(), text, re.I)
    if hits:
        findings.append(('BUNDLE-SECRET', label, hits[:3]))
print(f'[2] secret scans over {len(blob)//1024} KB of bundle: {len(findings)} hits')

# ---- 3. source maps + sensitive paths must be unreachable
for path, must in [('/_next/static/chunks/app/page.js.map', 404), ('/.env', 404),
                   ('/db/custom.db', 404), ('/prisma/schema.prisma', 404),
                   ('/server.log', 404), ('/.next/required-server-files.json', 404)]:
    s, _, _ = get(path)
    (ok if s in (404, 403) else findings).append(('PATH-LEAK' if s in (200,) else 'OK', path, s))
    print(f'[3] {path} -> {s} {"OK" if s in (404,403) else "LEAK!"}')

# ---- 4. unauthenticated API sweep — fail closed
probe_endpoints = [
    ('/api/users', 'GET'), ('/api/bookings', 'GET'), ('/api/awb', 'GET'),
    ('/api/audit', 'GET'), ('/api/dashboard', 'GET'), ('/api/rates', 'GET'),
    ('/api/awb-stock', 'GET'), ('/api/settings', 'GET'), ('/api/history', 'GET'),
    ('/api/billing/cass', 'GET'), ('/api/finance/cra', 'GET'),
    ('/api/flight-movement', 'GET'), ('/api/locks', 'GET'),
    ('/api/participants', 'GET'), ('/api/messages', 'GET'),
    ('/api/bookings', 'POST'), ('/api/users', 'POST'),
]
anon_fail, anon_leak = 0, []
for path, method in probe_endpoints:
    s, _, body = get(path, method=method, body='{"a":1}' if method == 'POST' else None)
    if s in (401, 403, 405, 422):
        anon_fail += 1
    else:
        anon_leak.append((method, path, s, body[:80]))
print(f'[4] unauth sweep: {anon_fail}/{len(probe_endpoints)} fail-closed; leaks: {anon_leak}')
for m, p, s, b in anon_leak:
    findings.append(('AUTH-BYPASS', f'{m} {p} answered {s} to anonymous: {b[:60]}', ''))

# ---- 5. API surface reconstruction (what an attacker learns from strings)
surface = sorted(set(re.findall(r'/api/[a-z0-9\-/{}\[\]_]+', text)))
print(f'[5] reconstructable API surface: {len(surface)} distinct paths (public OSS by design)')

print('\n==== RE-TEST VERDICT ====')
if findings:
    for f in findings: print('LEAK:', (f[0], f[1]))  # location only · no captured body
    sys.exit(1)
print('CLEAN — no secrets in bundle, no .map, no sensitive paths, anonymous requests fail closed.')
