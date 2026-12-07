/**
 * TEST CLEANUP · reset the three core logins to the operator spec
 * (admin/admin · gha/gha · agent/agent) and clear lockout state.
 * Used by the auth test suite — a live deployment has no reason to run
 * this (Admin → User Accounts resets passwords through the audited API).
 *
 * Run: bun scripts/reset-core-logins.ts
 */
import { PrismaClient } from '@prisma/client'
import { scryptSync, randomBytes } from 'node:crypto'

const hashPassword = (pw: string): string => {
  const salt = randomBytes(16).toString('hex')
  return `scrypt$${salt}$${scryptSync(pw, salt, 64).toString('hex')}`
}

const db = new PrismaClient()
const spec: Record<string, string> = { admin: 'admin', gha: 'gha', agent: 'agent', 'ops.lhe': 'demo123' }
for (const [username, password] of Object.entries(spec)) {
  await db.user.update({
    where: { username },
    data: { passwordHash: hashPassword(password), pwdSetAt: new Date(), failedLoginCount: 0, lockedUntil: null },
  })
  console.log(`reset core login: ${username} (password reset to fixture value)`)
}
// policy back to shipped defaults (delete the override row entirely)
await db.setting.deleteMany({ where: { key: 'password_policy' } })
console.log('password_policy override removed · defaults active')
await db.$disconnect()
