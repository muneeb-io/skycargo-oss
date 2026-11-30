/**
 * Conditional seed guard — run the full demo seed ONLY when the database
 * is empty. Wired into `bun run dev` so a sandbox/session database reset
 * self-heals on the next server start, while a restart inside a live
 * session never wipes data the user created.
 *
 * ALWAYS (empty DB or not) it then ensures the CORE LOGINS exist with the
 * operator-specified credentials (user spec G-8):
 *     admin / admin · gha / gha · agent / agent   (scrypt-hashed)
 * The password reset only fires when the stored hash is EMPTY or still
 * holds a previous default (the username itself or 'demo123') — a password
 * an operator actually changed is never overwritten on dev restarts.
 *
 * Run: bun prisma/seed-if-empty.ts   (exits 0 either way)
 */
import { PrismaClient } from '@prisma/client'
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto'

const db = new PrismaClient()

// ---- scrypt hashing (same format as src/lib/auth.ts) ----------------
function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}

function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, salt, hash] = stored.split('$')
    if (scheme !== 'scrypt' || !salt || !hash) return false
    const candidate = scryptSync(password, salt, 64)
    return timingSafeEqual(candidate, Buffer.from(hash, 'hex'))
  } catch {
    return false
  }
}

const users = await db.user.count()
if (users === 0) {
  console.log('[seed-if-empty] database empty — seeding demo dataset...')
  await import('./seed')
} else {
  console.log(`[seed-if-empty] database already has ${users} users — skipping seed`)
}

// ---------------------------------------------------------------------
// CORE LOGINS · idempotent, runs on EVERY dev boot (user spec:
// "admin id k user name admin password admin · gha ka gha · agent ka agent").
// Password is (re)applied only when missing or still a known default, so a
// real operator-changed password survives. Roles/participants/station are
// kept aligned so the logins land in the right portal with the right scope.
// ---------------------------------------------------------------------
const ghaOffice = await db.participant.findFirst({ where: { type: 'GHA' }, select: { id: true, code: true } })
const agentOffice = await db.participant.findFirst({ where: { type: 'AGENT' }, select: { id: true, code: true } })

const CORE_LOGINS = [
  {
    username: 'admin', name: 'System Administrator', role: 'ADMIN', password: 'admin',
    station: 'LHE', email: 'admin@skycargo.example', employeeNo: 'SQX-0001', jobTitle: 'System Administrator',
    pwdNoExpiration: true, participantId: null as string | null, office: 'HQ',
  },
  {
    username: 'gha', name: 'GHA Operations', role: 'GHA', password: 'gha',
    station: 'LHE', email: 'gha@skycargo.example', employeeNo: 'GHA-0002', jobTitle: 'Ground Handling',
    pwdNoExpiration: false, participantId: ghaOffice?.id ?? null, office: 'GHA office',
  },
  {
    username: 'agent', name: 'Cargo Agent (Portal)', role: 'AGENT', password: 'agent',
    station: 'LHE', email: 'agent@skycargo.example', employeeNo: 'AGT-0003', jobTitle: 'Forwarder Portal',
    pwdNoExpiration: false, participantId: agentOffice?.id ?? null, office: 'Agent office',
  },
] as const

for (const core of CORE_LOGINS) {
  const existing = await db.user.findUnique({ where: { username: core.username } })
  if (!existing) {
    await db.user.create({
      data: {
        username: core.username,
        name: core.name,
        email: core.email,
        role: core.role,
        passwordHash: hashPassword(core.password),
        pwdSetAt: new Date(),
        pwdNoExpiration: core.pwdNoExpiration,
        station: core.station,
        office: core.office,
        employeeNo: core.employeeNo,
        jobTitle: core.jobTitle,
        allowNonSso: true,
        active: true,
        ...(core.participantId ? { participantId: core.participantId } : {}),
      },
    })
    console.log(`[seed-if-empty] core login created: ${core.username} / ${core.password} (${core.role})`)
    continue
  }

  // role/scope alignment (e.g. an older DB where 'agent' had no participant)
  const needsScope = (core.participantId && existing.participantId !== core.participantId) || existing.role !== core.role || !existing.active
  if (needsScope) {
    await db.user.update({
      where: { id: existing.id },
      data: {
        role: core.role,
        active: true,
        ...(core.participantId && existing.participantId !== core.participantId ? { participantId: core.participantId } : {}),
      },
    })
  }

  // password: only fill/reset when empty or still on a documented default
  const stored = existing.passwordHash
  const isDefault = stored === '' || verifyPassword(core.username, stored) || verifyPassword('demo123', stored)
  if (isDefault) {
    await db.user.update({
      where: { id: existing.id },
      data: { passwordHash: hashPassword(core.password), pwdSetAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    })
    console.log(`[seed-if-empty] core login password aligned to spec: ${core.username} / ${core.password} (${core.role})`)
  } else {
    console.log(`[seed-if-empty] core login ${core.username}: custom password kept (not overwritten)`)
  }
}

await db.$disconnect()
