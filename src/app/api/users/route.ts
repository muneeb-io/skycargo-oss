import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'
import { hashPassword } from '@/lib/auth'
import { getPasswordPolicy } from '@/lib/cargo/policy-store'
import {
  STAFF_ROLES, passwordPolicy, composeName,
  normalizeUsername, isLandingModule, isStationCode, MAX_DUTY_PERMIT,
} from '@/lib/cargo/user-account'
import type { Role } from '@/lib/cargo/constants'

/**
 * USER ACCOUNTS · staff page API (Airline / GHA / GSA staff).
 *
 * The Cargospot "User" screen is split across two creation pages
 * (user request): THIS route serves the full staff form — every field
 * of the legacy screen exists here — while agent portal accounts are
 * minted by POST /api/users/agent with an office-bound simplified body.
 *
 * GET  /api/users · full account list (both pages read from here and
 *                    filter by role client-side; one query, no drift)
 * POST /api/users · create a STAFF account with the full field set
 */

const listSelect = {
  // passwordHash deliberately excluded — serialized away below; the UI
  // gets passwordSet/pwdSetAt/pwdNoExpiration instead of the secret
  id: true, username: true, name: true, email: true, role: true, active: true,
  participantId: true, createdAt: true,
  lastName: true, firstName: true, middleInitial: true, allowNonSso: true,
  employeeNo: true, managerEmployeeNo: true, jobTitle: true, language: true,
  phone: true, remarks: true, dutyText: true, untilDate: true, lastUseAt: true,
  forCarrier: true, defaultCarrier: true, carrierGroup: true, cashBox: true,
  moduleKey: true, agentParticipantId: true, isGuest: true, customsRef: true,
  office: true, station: true, accountStationList: true,
  pwdNoExpiration: true, pwdSetAt: true,
  passwordHash: true,
  participant: { select: { code: true, name: true, type: true } },
  agentParticipant: { select: { code: true, name: true } },
  stations: { orderBy: { seq: 'asc' as const }, select: { station: true, seq: true } },
  duties: { orderBy: { code: 'asc' as const }, select: { code: true, permit: true } },
} satisfies Prisma.UserSelect

function serialize(u: Record<string, unknown>) {
  const { passwordHash, ...rest } = u as { passwordHash: string }
  return { ...rest, passwordSet: passwordHash !== '' }
}

/** GET /api/users · accounts for the User Accounts + Agent Users pages. */
export async function GET(req: Request) {
  return handler(async () => {
    authorize(req, 'user.read') // P-02: staff+ only (writes are ADMIN)
    const users = await db.user.findMany({
      select: listSelect,
      orderBy: { username: 'asc' },
    })
    return ok({ users: users.map(serialize) })
  })
}

/* ------------------------------------------------------------------ */
/* Staff create · the full Cargospot User form                        */
/* ------------------------------------------------------------------ */

const stationListSchema = z
  .array(z.string().trim().toUpperCase().refine(isStationCode, 'Station must be an IATA 3-letter code'))
  .max(20, 'At most 20 stations')
  .optional()

const dutyListSchema = z
  .array(
    z.object({
      code: z.string().trim().min(1).max(40),
      permit: z.number().int().min(0).max(MAX_DUTY_PERMIT),
    }),
  )
  .max(40, 'At most 40 duty codes')
  .optional()

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''))

const staffSchema = z
  .object({
    username: z.string().min(3).max(24),
    // name parts (Cargospot splits Last / First / Middle-Initial; the
    // display `name` is composed server-side so lists stay uniform).
    // OPTIONAL at schema level — the superRefine below enforces "either
    // the split parts or a legacy `name`", so the old quick-create bodies
    // (name-only) keep working against this endpoint.
    lastName: z.string().trim().max(60).optional().or(z.literal('')),
    firstName: z.string().trim().max(60).optional().or(z.literal('')),
    middleInitial: optionalText(2),
    // the legacy quick-create accepted a single `name` — still supported
    // for API compat, but ignored when last+first are present
    name: optionalText(80),
    email: z.string().trim().email().optional().or(z.literal('')),
    role: z.enum(STAFF_ROLES),
    participantId: z.string().optional().nullable(), // employer GHA office (optional for staff)
    allowNonSso: z.boolean().optional(),
    employeeNo: optionalText(16),
    managerEmployeeNo: optionalText(16),
    jobTitle: optionalText(60),
    language: z.enum(['EN', 'UR', 'AR']).optional(),
    phone: optionalText(20),
    remarks: optionalText(2000),
    dutyText: optionalText(200),
    untilDate: z.string().optional().or(z.literal('')), // ISO date · '' = no expiry
    forCarrier: optionalText(16),
    defaultCarrier: optionalText(16),
    carrierGroup: optionalText(40),
    cashBox: optionalText(20),
    moduleKey: optionalText(40),
    agentParticipantId: z.string().optional().nullable(), // "Agent" link
    isGuest: z.boolean().optional(),
    customsRef: optionalText(40),
    office: optionalText(60),
    station: optionalText(3),
    accountStationList: z.boolean().optional(),
    stations: stationListSchema,
    dutyCodes: dutyListSchema,
    // password block · demo accounts may still be minted passwordless
    // (login demo switch) · production deployments always send one
    password: z.string().optional().or(z.literal('')),
    noPwdExpiration: z.boolean().optional(),
  })
  .superRefine((b, ctx) => {
    // either the split name parts or the legacy `name` must be present
    if (b.lastName?.trim() && b.firstName?.trim()) return
    if (b.name && b.name.trim().length >= 2) return
    ctx.addIssue({ code: 'custom', path: ['lastName'], message: 'Last name and First name are required' })
  })

/** POST /api/users · create a staff account (Airline / GHA / GSA).
 * 'user.manage' (ADMIN) gate — a stolen staff token or forged demo
 * header cannot mint identities. Every rule carries its reason inline. */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'user.manage')
    const body = staffSchema.parse(await req.json())
    const username = normalizeUsername(body.username)

    // ---- password policy (shared pure lib, unit-tested) ----
    let passwordHash = ''
    let pwdSetAt: Date | null = null
    if (body.password) {
      const pol = passwordPolicy(body.password, await getPasswordPolicy())
      if (!pol.ok) throw new AppError(pol.msg ?? 'Weak password', 422)
      passwordHash = hashPassword(body.password)
      pwdSetAt = new Date()
    }

    // ---- untilDate guard: must parse; past dates are accepted (an admin
    //      may be importing a back-dated roster) but a nonsense date is 422
    let untilDate: Date | null = null
    if (body.untilDate) {
      const d = new Date(body.untilDate)
      if (Number.isNaN(d.getTime())) throw new AppError('untilDate is not a valid date', 422)
      untilDate = d
    }

    // ---- landing module whitelist (no deep-link into a module the role
    //      cannot open · MODULE.create is checked at open time anyway) ----
    if (body.moduleKey && !isLandingModule(body.moduleKey)) {
      throw new AppError('Unknown landing module', 422)
    }

    // ---- duty codes must exist in the ACTIVE catalog (integrity: a typo
    //      in the form must not silently create a dead permission) ----
    const dutyInput = body.dutyCodes ?? []
    if (dutyInput.length) {
      const codes = [...new Set(dutyInput.map((d) => d.code))]
      const known = await db.dutyCode.findMany({
        where: { code: { in: codes }, active: true },
        select: { code: true },
      })
      const knownSet = new Set(known.map((k) => k.code))
      const missing = codes.filter((c) => !knownSet.has(c))
      if (missing.length) throw new AppError(`Unknown or inactive duty code(s): ${missing.join(', ')}`, 422)
    }

    // ---- referenced participants must exist ----
    if (body.participantId) {
      const p = await db.participant.findUnique({ where: { id: body.participantId }, select: { id: true } })
      if (!p) throw new AppError('Linked participant not found', 422)
    }
    if (body.agentParticipantId) {
      const p = await db.participant.findUnique({ where: { id: body.agentParticipantId }, select: { id: true } })
      if (!p) throw new AppError('Agent office (link) not found', 422)
    }

    // ---- station list: dedupe, keep order (list box rows 1..n) ----
    const stationRows = [...new Set(body.stations ?? [])].map((station, i) => ({ station, seq: i }))
    if (body.station && !isStationCode(body.station)) throw new AppError('Home station must be an IATA 3-letter code', 422)

    const displayName =
      body.lastName?.trim() && body.firstName?.trim()
        ? composeName(body.lastName, body.firstName, body.middleInitial)
        : (body.name ?? username)

    try {
      const createdId = await db.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            username,
            name: displayName,
            email: body.email || null,
            role: body.role as Role,
            participantId: body.participantId || null,
            lastName: body.lastName || null,
            firstName: body.firstName || null,
            middleInitial: body.middleInitial || null,
            allowNonSso: body.allowNonSso ?? true,
            employeeNo: body.employeeNo || null,
            managerEmployeeNo: body.managerEmployeeNo || null,
            jobTitle: body.jobTitle || null,
            language: body.language ?? 'EN',
            phone: body.phone || null,
            remarks: body.remarks || null,
            dutyText: body.dutyText || null,
            untilDate,
            forCarrier: body.forCarrier || null,
            defaultCarrier: body.defaultCarrier || null,
            carrierGroup: body.carrierGroup || null,
            cashBox: body.cashBox || null,
            moduleKey: body.moduleKey || null,
            agentParticipantId: body.agentParticipantId || null,
            isGuest: body.isGuest ?? false,
            customsRef: body.customsRef || null,
            office: body.office || null,
            station: body.station || null,
            accountStationList: body.accountStationList ?? false,
            pwdNoExpiration: body.noPwdExpiration ?? false,
            pwdSetAt,
            passwordHash,
          },
          select: { id: true },
        })
        if (stationRows.length) {
          await tx.userStation.createMany({ data: stationRows.map((s) => ({ ...s, userId: created.id })) })
        }
        if (dutyInput.length) {
          await tx.userDuty.createMany({
            data: dutyInput.map((d) => ({ userId: created.id, code: d.code, permit: d.permit })),
          })
        }
        return created.id
      })
      // RE-FETCH after the transaction: the in-transaction snapshot cannot
      // include the list-box rows created after the user itself.
      const user = await db.user.findUniqueOrThrow({ where: { id: createdId }, select: listSelect })

      // audit AFTER the mutation committed; secret never enters the trail
      await auditLog(caller, 'USER.CREATE', 'User', user.username, {
        kind: 'STAFF',
        role: user.role,
        employeeNo: user.employeeNo,
        stations: stationRows.map((s) => s.station),
        duties: dutyInput.map((d) => `${d.code}:${d.permit}`),
        passwordSet: passwordHash !== '',
      })
      return ok({ user: serialize(user) }, 201)
    } catch (e) {
      // P2002 = unique constraint (username or email) · map the Prisma
      // internals to a 409 the form can show next to the field
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('That username or email is already registered', 409)
      }
      throw e
    }
  })
}
