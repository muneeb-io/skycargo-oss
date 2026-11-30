import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'
import { hashPassword } from '@/lib/auth'
import { getPasswordPolicy } from '@/lib/cargo/policy-store'
import {
  passwordPolicy, composeName, normalizeUsername, isStationCode, MAX_DUTY_PERMIT,
} from '@/lib/cargo/user-account'

/**
 * AGENT USERS · the SEPARATE agent-page API (user request: "agent k liay
 * alag page hu"). Agent portal accounts are office-bound identities of a
 * participant (forwarder), not airline staff:
 *   - role is FORCED to AGENT (no privilege escalation through the form)
 *   - the agent office (participant) is REQUIRED and must be an AGENT-type
 *     client · every booking/AWB this login makes scopes to that office
 *   - the field set is the simplified office form (identity, contact,
 *     duties, portal window) · NOT the full staff carrier block
 * POST /api/users/agent · create an agent account
 */

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''))

const agentSchema = z.object({
  username: z.string().min(3).max(24),
  lastName: z.string().trim().min(1, 'Last name is required').max(60),
  firstName: z.string().trim().min(1, 'First name is required').max(60),
  middleInitial: optionalText(2),
  // the agent office · REQUIRED here (unlike staff where it is optional)
  participantId: z.string().min(1, 'Agent office is required'),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: optionalText(20),
  language: z.enum(['EN', 'UR', 'AR']).optional(),
  station: optionalText(3),
  office: optionalText(60),
  remarks: optionalText(2000),
  // portal access window · '' = unlimited
  untilDate: z.string().optional().or(z.literal('')),
  // duty assignment for portal screens (booking/quote/track) — same
  // validated catalog list as the staff form
  dutyCodes: z
    .array(z.object({ code: z.string().trim().min(1).max(40), permit: z.number().int().min(0).max(MAX_DUTY_PERMIT) }))
    .max(40)
    .optional(),
  password: z.string().optional().or(z.literal('')),
  noPwdExpiration: z.boolean().optional(),
})

/** POST /api/users/agent · mint an agent office login ('user.manage' gate). */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'user.manage')
    const body = agentSchema.parse(await req.json())
    const username = normalizeUsername(body.username)

    // ---- password policy (same pure lib as staff page) ----
    let passwordHash = ''
    let pwdSetAt: Date | null = null
    if (body.password) {
      const pol = passwordPolicy(body.password, await getPasswordPolicy())
      if (!pol.ok) throw new AppError(pol.msg ?? 'Weak password', 422)
      passwordHash = hashPassword(body.password)
      pwdSetAt = new Date()
    }

    // ---- the office must exist AND be an agent-type client · the AGENT
    //      role derives its data scope (x-participant-id / token payload)
    //      from this link, so linking a SHIPPER here would leak tenant data
    const office = await db.participant.findUnique({
      where: { id: body.participantId },
      select: { id: true, code: true, name: true, type: true, active: true },
    })
    if (!office) throw new AppError('Agent office not found', 422)
    if (office.type !== 'AGENT') throw new AppError('Only AGENT-type participants can hold agent portal logins', 422)

    // ---- duties must exist in the ACTIVE catalog (same integrity rule
    //      as the staff route) ----
    const dutyInput = body.dutyCodes ?? []
    if (dutyInput.length) {
      const codes = [...new Set(dutyInput.map((d) => d.code))]
      const known = await db.dutyCode.findMany({ where: { code: { in: codes }, active: true }, select: { code: true } })
      const knownSet = new Set(known.map((k) => k.code))
      const missing = codes.filter((c) => !knownSet.has(c))
      if (missing.length) throw new AppError(`Unknown or inactive duty code(s): ${missing.join(', ')}`, 422)
    }

    let untilDate: Date | null = null
    if (body.untilDate) {
      const d = new Date(body.untilDate)
      if (Number.isNaN(d.getTime())) throw new AppError('untilDate is not a valid date', 422)
      untilDate = d
    }
    if (body.station && !isStationCode(body.station)) throw new AppError('Station must be an IATA 3-letter code', 422)

    const displayName = composeName(body.lastName, body.firstName, body.middleInitial)

    try {
      const user = await db.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            username,
            name: displayName,
            email: body.email || null,
            // role is FORCED · the body carries no role field by design,
            // so this endpoint can never mint an ADMIN (URL == privilege)
            role: 'AGENT',
            participantId: office.id,
            lastName: body.lastName || null,
            firstName: body.firstName || null,
            middleInitial: body.middleInitial || null,
            language: body.language ?? 'EN',
            phone: body.phone || null,
            remarks: body.remarks || null,
            untilDate,
            station: body.station || null,
            office: body.office || null,
            // agent portal logins are office visitors of the airline
            // systems · restricted surfaces apply via the AGENT role
            // itself, isGuest stays false
            isGuest: false,
            pwdNoExpiration: body.noPwdExpiration ?? false,
            pwdSetAt,
            passwordHash,
          },
        })
        if (dutyInput.length) {
          await tx.userDuty.createMany({
            data: dutyInput.map((d) => ({ userId: created.id, code: d.code, permit: d.permit })),
          })
        }
        return created
      })

      await auditLog(caller, 'USER.CREATE', 'User', user.username, {
        kind: 'AGENT',
        office: `${office.code} · ${office.name}`,
        duties: dutyInput.map((d) => `${d.code}:${d.permit}`),
        passwordSet: passwordHash !== '',
      })
      const { passwordHash: _ph, ...safe } = user
      return ok({ user: { ...safe, passwordSet: passwordHash !== '' } }, 201)
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('That username or email is already registered', 409)
      }
      throw e
    }
  })
}
