// ============================================================
// Unit tests - ip.ts (trust-order client IP), api.ts (error
// sanitization + authorization gates), refs.ts (unique refs)
// Coverage-targeted: these modules were at 0-15%.
// ============================================================
import { describe, expect, test } from 'bun:test'
import { NextResponse } from 'next/server'
import { ZodError } from 'zod'
import { Prisma } from '@prisma/client'
import { clientIp } from '../../src/lib/ip'
import {
  AppError,
  authorize,
  authorizeRead,
  fail,
  handler,
  ok,
  parseId,
  scopeParticipantId,
} from '../../src/lib/api'
import { createWithUniqueRef, nextSeq } from '../../src/lib/refs'

function req(headers: Record<string, string>): Request {
  return new Request('http://localhost/api/test', { headers })
}

describe('clientIp trust order', () => {
  test('x-real-ip wins over any client-controlled XFF', () => {
    const r = req({ 'x-real-ip': '10.0.0.9', 'x-forwarded-for': '1.2.3.4, 5.6.7.8' })
    expect(clientIp(r)).toBe('10.0.0.9')
  })

  test('uses the LAST XFF entry (closest trusted hop)', () => {
    const r = req({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8, 9.9.9.9' })
    expect(clientIp(r)).toBe('9.9.9.9')
  })

  test('single-entry XFF: the only entry is also the last one', () => {
    const r = req({ 'x-forwarded-for': 'spoofed-ip' })
    expect(clientIp(r)).toBe('spoofed-ip')
  })

  test('two-entry XFF: second hop wins over client-typed first', () => {
    const r = req({ 'x-forwarded-for': 'spoofed-ip, real-gateway-seen-ip' })
    expect(clientIp(r)).toBe('real-gateway-seen-ip')
  })

  test('trims whitespace around entries', () => {
    const r = req({ 'x-forwarded-for': '  a.b.c.d ,  e.f.g.h  ' })
    expect(clientIp(r)).toBe('e.f.g.h')
    const r2 = req({ 'x-real-ip': '  1.1.1.1  ' })
    expect(clientIp(r2)).toBe('1.1.1.1')
  })

  test('no proxy headers -> local', () => {
    expect(clientIp(req({}))).toBe('local')
  })

  test('blank XFF entries are filtered -> local when nothing remains', () => {
    const r = req({ 'x-forwarded-for': ' , , ' })
    expect(clientIp(r)).toBe('local')
  })
})

describe('ok / fail helpers', () => {
  test('ok returns 200 JSON by default and custom status when given', async () => {
    const a = ok({ hello: 'world' }) as NextResponse
    expect(a.status).toBe(200)
    expect(await a.json()).toEqual({ hello: 'world' })
    const b = ok({ id: 1 }, 201) as NextResponse
    expect(b.status).toBe(201)
  })

  test('fail carries message + status + extra', async () => {
    const r = fail('nope', 404, { hint: 'check id' }) as NextResponse
    expect(r.status).toBe(404)
    const body = await r.json()
    expect(body.error).toBe('nope')
    expect(body.hint).toBe('check id')
  })

  test('AppError carries an explicit status', () => {
    expect(new AppError('boom', 418).status).toBe(418)
    expect(new AppError('boom').status).toBe(400)
  })
})

describe('handler error sanitization (P-17: never leak internals)', () => {
  test('successful fn passes straight through', async () => {
    const out = await handler(async () => 42)
    expect(out).toBe(42)
  })

  test('ZodError -> 422 with validation message', async () => {
    const z = new ZodError([])
    const res = (await handler(async () => {
      throw z
    })) as NextResponse
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('Validation error')
  })

  test('custom status error (SsrfError-style) keeps its status and message', async () => {
    const res = (await handler(async () => {
      throw { status: 403, message: 'blocked private host' }
    })) as NextResponse
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('blocked private host')
  })

  test('lock conflict (423) includes the holder', async () => {
    const res = (await handler(async () => {
      throw { status: 423, holder: 'agent-x', message: 'record is locked' }
    })) as NextResponse
    expect(res.status).toBe(423)
    const body = await res.json()
    expect(body.holder).toBe('agent-x')
  })

  test('Prisma P2002 -> 409 duplicate', async () => {
    const e = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' })
    const res = (await handler(async () => {
      throw e
    })) as NextResponse
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('Duplicate')
  })

  test('Prisma P2025 -> 404', async () => {
    const e = new Prisma.PrismaClientKnownRequestError('gone', { code: 'P2025', clientVersion: 'test' })
    const res = (await handler(async () => {
      throw e
    })) as NextResponse
    expect(res.status).toBe(404)
  })

  test('SQLITE_BUSY -> 503 retry-friendly message', async () => {
    const res = (await handler(async () => {
      throw { code: 'SQLITE_BUSY' }
    })) as NextResponse
    expect(res.status).toBe(503)
  })

  test('internal crash signature -> generic 500, no leak', async () => {
    const res = (await handler(async () => {
      throw new Error("Cannot read property 'x' of undefined")
    })) as NextResponse
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Internal error')
  })

  test('intentional business message: not found -> 404', async () => {
    const res = (await handler(async () => {
      throw new Error('Booking not found')
    })) as NextResponse
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('Booking not found')
  })

  test('intentional business message: forbidden -> 403', async () => {
    const res = (await handler(async () => {
      throw new Error('forbidden by embargo')
    })) as NextResponse
    expect(res.status).toBe(403)
  })

  test('plain business error -> 400', async () => {
    const res = (await handler(async () => {
      throw new Error('Overbooking: only 120 kg available')
    })) as NextResponse
    expect(res.status).toBe(400)
  })

  test('throwing a non-Error value -> 500', async () => {
    const res = (await handler(async () => {
      throw 42
    })) as NextResponse
    expect(res.status).toBe(500)
  })
})

describe('authorize / authorizeRead gates', () => {
  const admin = req({ 'x-user-role': 'ADMIN', 'x-username': 'root' })
  const agent = req({ 'x-user-role': 'AGENT', 'x-username': 'agent1', 'x-participant-id': 'p1' })

  test('GUEST -> 401 with login hint', async () => {
    try {
      authorize(req({}), 'booking.read')
      expect.unreachable()
    } catch (e) {
      expect((e as AppError).status).toBe(401)
      expect((e as AppError).message).toContain('login')
    }
  })

  test('allowed role passes and returns the caller', () => {
    const caller = authorize(agent, 'booking.read')
    expect(caller.role).toBe('AGENT')
    expect(caller.participantId).toBe('p1')
  })

  test('insufficient role -> 403 naming role and permission', async () => {
    try {
      authorize(agent, 'user.manage')
      expect.unreachable()
    } catch (e) {
      const err = e as AppError
      expect(err.status).toBe(403)
      expect(err.message).toContain('AGENT')
      expect(err.message).toContain('user.manage')
    }
  })

  test('ADMIN passes any permission', () => {
    expect(authorize(admin, 'user.manage').role).toBe('ADMIN')
  })

  test('authorizeRead: GUEST without permission -> 401', async () => {
    try {
      authorizeRead(req({}), 'user.manage')
      expect.unreachable()
    } catch (e) {
      expect((e as AppError).status).toBe(401)
    }
  })
})

describe('scopeParticipantId ownership enforcement (P-06)', () => {
  const agent = { role: 'AGENT' as const, username: 'a1', participantId: 'p1', station: null, mode: 'demo' as const }
  const agentNoP = { role: 'AGENT' as const, username: 'a2', participantId: null, station: null, mode: 'demo' as const }
  const admin = { role: 'ADMIN' as const, username: 'root', participantId: null, station: null, mode: 'demo' as const }

  test('own-scoped role without requested id -> forced to own participant', () => {
    expect(scopeParticipantId(agent, null, 'booking.read')).toBe('p1')
    expect(scopeParticipantId(agent, 'p1', 'booking.read')).toBe('p1')
  })

  test('own-scoped role requesting another participant -> 403', async () => {
    try {
      scopeParticipantId(agent, 'p-other', 'booking.read')
      expect.unreachable()
    } catch (e) {
      expect((e as AppError).status).toBe(403)
    }
  })

  test('own-scoped role without linked participant -> 403', async () => {
    try {
      scopeParticipantId(agentNoP, null, 'booking.read')
      expect.unreachable()
    } catch (e) {
      expect((e as AppError).status).toBe(403)
      expect((e as AppError).message).toContain('no participant linked')
    }
  })

  test('ADMIN is not own-scoped: requested id passes through', () => {
    expect(scopeParticipantId(admin, 'p9', 'booking.read')).toBe('p9')
  })

  test('non-own-scoped caller without requested id -> 422', async () => {
    try {
      scopeParticipantId(admin, null, 'user.manage')
      expect.unreachable()
    } catch (e) {
      expect((e as AppError).status).toBe(422)
    }
  })
})

describe('parseId', () => {
  test('returns the param when present', () => {
    expect(parseId('abc')).toBe('abc')
  })
  test('missing param -> 400', async () => {
    try {
      parseId(undefined)
      expect.unreachable()
    } catch (e) {
      expect((e as AppError).status).toBe(400)
    }
  })
})

describe('nextSeq', () => {
  test('returns the upserted counter value for the namespace', async () => {
    const seen: string[] = []
    const tx = {
      counter: {
        async upsert(args: any) {
          seen.push(args.where.name)
          return { value: 7 }
        },
      },
    }
    const v = await nextSeq(tx as any, 'awb-555')
    expect(v).toBe(7)
    expect(seen).toEqual(['awb-555'])
  })
})

describe('createWithUniqueRef retry-on-collision', () => {
  const p2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' })

  test('success on first attempt', async () => {
    const out = await createWithUniqueRef(
      async () => 1,
      (s) => `R-${s}`,
      async (ref) => ({ ref }),
    )
    expect(out.ref).toBe('R-1')
  })

  test('P2002 collision is retried and heals', async () => {
    let seqCalls = 0
    let createCalls = 0
    const out = await createWithUniqueRef(
      async () => {
        seqCalls += 1
        return seqCalls
      },
      (s) => `R-${s}`,
      async () => {
        createCalls += 1
        if (createCalls < 3) throw p2002()
        return { ok: true }
      },
    )
    expect(out).toEqual({ ok: true })
    expect(seqCalls).toBe(3)
    expect(createCalls).toBe(3)
  })

  test('non-P2002 errors are NOT retried', async () => {
    let calls = 0
    await expect(
      createWithUniqueRef(
        async () => 1,
        (s) => `R-${s}`,
        async () => {
          calls += 1
          throw new Error('business rule')
        },
      ),
    ).rejects.toThrow('business rule')
    expect(calls).toBe(1)
  })

  test('exhausted attempts raise the friendly allocation error', async () => {
    await expect(
      createWithUniqueRef(
        async () => 1,
        (s) => `R-${s}`,
        async () => {
          throw p2002()
        },
        3,
      ),
    ).rejects.toThrow('Could not allocate a unique reference')
  })
})
