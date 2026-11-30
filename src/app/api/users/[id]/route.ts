import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { handler, ok, authorize, AppError } from '@/lib/api'
import { auditLog } from '@/lib/audit'
import { composeName, isLandingModule, isStationCode, MAX_DUTY_PERMIT } from '@/lib/cargo/user-account'

/**
 * PATCH /api/users/[id] · admin edits an account profile (User Accounts
 * staff page / Agent Users page / legacy Users & RBAC quick edit).
 *
 * DESIGN NOTES (each rule has a reason):
 * - Permission 'user.manage' (ADMIN only) · same gate as POST /api/users, so
 *   a stolen staff token or a forged demo header cannot mutate identities.
 * - `username` is deliberately NOT editable: it is the login identifier and
 *   the actor string written into AuditLog rows (audit trail stability).
 * - `role` stays editable but GUEST is excluded: guest is the
 *   unauthenticated public role, granting it from the form would silently
 *   disable every permission check for that login.
 * - Self-protection: an admin cannot change their own role or deactivate
 *   their own account. Reason: prevents accidental privilege loss / lockout
 *   (there is no password-reset mailer in the demo to recover from it).
 * - Last-admin guard: the change may not remove/deactivate the only active
 *   ADMIN. Reason: RBAC continuity — a system with zero admins cannot mint
 *   another one through the UI.
 * - Passwords are NOT handled here: credentials go through
 *   POST /api/users/[id]/password so a profile edit can never carry a
 *   secret and the audit trail keeps credential events separate.
 * - Stations & duty codes, when present in the body, REPLACE the whole
 *   list (list-box semantics: the screen shows the final rows) inside the
 *   same transaction as the profile write.
 * - Every change is audit-logged with before/after.
 */
const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(''))

const patchSchema = z
  .object({
    // legacy quick-edit fields
    name: optionalText(80),
    email: z.string().trim().email().optional().or(z.literal('')).or(z.null()),
    role: z.enum(['ADMIN', 'AIRLINE_STAFF', 'GHA', 'GSA', 'AGENT', 'MANAGEMENT']).optional(),
    participantId: z.string().optional().nullable(),
    active: z.boolean().optional(),
    // staff/agent account form fields
    lastName: optionalText(60),
    firstName: optionalText(60),
    middleInitial: optionalText(2),
    allowNonSso: z.boolean().optional(),
    employeeNo: optionalText(16),
    managerEmployeeNo: optionalText(16),
    jobTitle: optionalText(60),
    language: z.enum(['EN', 'UR', 'AR']).optional(),
    phone: optionalText(20),
    remarks: optionalText(2000),
    dutyText: optionalText(200),
    untilDate: z.string().optional().or(z.literal('')).or(z.null()),
    forCarrier: optionalText(16),
    defaultCarrier: optionalText(16),
    carrierGroup: optionalText(40),
    cashBox: optionalText(20),
    moduleKey: optionalText(40),
    agentParticipantId: z.string().optional().nullable(),
    isGuest: z.boolean().optional(),
    customsRef: optionalText(40),
    office: optionalText(60),
    station: optionalText(3),
    accountStationList: z.boolean().optional(),
    // list-box replaces (absent = untouched)
    stations: z.array(z.string().trim().toUpperCase().refine(isStationCode, 'Station must be IATA 3-letter')).max(20).optional(),
    dutyCodes: z.array(z.object({ code: z.string().trim().min(1).max(40), permit: z.number().int().min(0).max(MAX_DUTY_PERMIT) })).max(40).optional(),
  })
  .refine((p) => Object.keys(p).length > 0, { message: 'Nothing to update' })

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const caller = authorize(req, 'user.manage')
    const { id } = await params
    const body = patchSchema.parse(await req.json())

    const before = await db.user.findUnique({
      where: { id },
      include: { participant: { select: { code: true } }, stations: true, duties: true },
    })
    if (!before) throw new AppError('User not found', 404)

    // ---- self-protection (see DESIGN NOTES) ----
    const selfEdit = caller.username === before.username
    const roleChange = body.role !== undefined && body.role !== before.role
    const deactivate = body.active === false && before.active
    if (selfEdit && (roleChange || deactivate)) {
      throw new AppError('You cannot change your own role or deactivate your own account', 422)
    }

    // ---- last-active-ADMIN guard ----
    const demotesAdmin =
      (before.role === 'ADMIN' && body.role !== undefined && body.role !== 'ADMIN') || deactivate
    if (demotesAdmin && before.role === 'ADMIN' && before.active) {
      const activeAdmins = await db.user.count({ where: { role: 'ADMIN', active: true } })
      if (activeAdmins <= 1) throw new AppError('Cannot remove or deactivate the last active ADMIN', 422)
    }

    // ---- referential guards ----
    if (body.participantId) {
      const p = await db.participant.findUnique({ where: { id: body.participantId }, select: { id: true } })
      if (!p) throw new AppError('Linked participant not found', 422)
    }
    if (body.agentParticipantId) {
      const p = await db.participant.findUnique({ where: { id: body.agentParticipantId }, select: { id: true } })
      if (!p) throw new AppError('Agent office (link) not found', 422)
    }
    if (body.moduleKey && !isLandingModule(body.moduleKey)) throw new AppError('Unknown landing module', 422)
    if (body.station && !isStationCode(body.station)) throw new AppError('Home station must be an IATA 3-letter code', 422)
    let untilDate: Date | null | undefined
    if (body.untilDate !== undefined) {
      if (body.untilDate === '' || body.untilDate === null) untilDate = null
      else {
        const d = new Date(body.untilDate)
        if (Number.isNaN(d.getTime())) throw new AppError('untilDate is not a valid date', 422)
        untilDate = d
      }
    }
    const dutyInput = body.dutyCodes
    if (dutyInput?.length) {
      const codes = [...new Set(dutyInput.map((d) => d.code))]
      const known = await db.dutyCode.findMany({ where: { code: { in: codes }, active: true }, select: { code: true } })
      const knownSet = new Set(known.map((k) => k.code))
      const missing = codes.filter((c) => !knownSet.has(c))
      if (missing.length) throw new AppError(`Unknown or inactive duty code(s): ${missing.join(', ')}`, 422)
    }

    // ---- display name: re-compose when the name parts change (the staff
    //      form edits Last/First/MI, lists render the composed `name`) ----
    const newLast = body.lastName !== undefined ? body.lastName : before.lastName ?? ''
    const newFirst = body.firstName !== undefined ? body.firstName : before.firstName ?? ''
    const newMi = body.middleInitial !== undefined ? body.middleInitial : before.middleInitial
    const namePartsTouched =
      body.lastName !== undefined || body.firstName !== undefined || body.middleInitial !== undefined
    const recomposedName =
      namePartsTouched && newLast.trim() && newFirst.trim() ? composeName(newLast, newFirst, newMi) : undefined

    try {
      const user = await db.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { id },
          data: {
            ...(recomposedName ? { name: recomposedName } : body.name !== undefined ? { name: body.name.trim() } : {}),
            ...(body.email !== undefined ? { email: body.email || null } : {}),
            ...(body.role !== undefined ? { role: body.role } : {}),
            // '' normalised to null · '' means "unlink from tenant"
            ...(body.participantId !== undefined ? { participantId: body.participantId || null } : {}),
            ...(body.active !== undefined ? { active: body.active } : {}),
            ...(body.lastName !== undefined ? { lastName: body.lastName || null } : {}),
            ...(body.firstName !== undefined ? { firstName: body.firstName || null } : {}),
            ...(body.middleInitial !== undefined ? { middleInitial: body.middleInitial || null } : {}),
            ...(body.allowNonSso !== undefined ? { allowNonSso: body.allowNonSso } : {}),
            ...(body.employeeNo !== undefined ? { employeeNo: body.employeeNo || null } : {}),
            ...(body.managerEmployeeNo !== undefined ? { managerEmployeeNo: body.managerEmployeeNo || null } : {}),
            ...(body.jobTitle !== undefined ? { jobTitle: body.jobTitle || null } : {}),
            ...(body.language !== undefined ? { language: body.language } : {}),
            ...(body.phone !== undefined ? { phone: body.phone || null } : {}),
            ...(body.remarks !== undefined ? { remarks: body.remarks || null } : {}),
            ...(body.dutyText !== undefined ? { dutyText: body.dutyText || null } : {}),
            ...(untilDate !== undefined ? { untilDate } : {}),
            ...(body.forCarrier !== undefined ? { forCarrier: body.forCarrier || null } : {}),
            ...(body.defaultCarrier !== undefined ? { defaultCarrier: body.defaultCarrier || null } : {}),
            ...(body.carrierGroup !== undefined ? { carrierGroup: body.carrierGroup || null } : {}),
            ...(body.cashBox !== undefined ? { cashBox: body.cashBox || null } : {}),
            ...(body.moduleKey !== undefined ? { moduleKey: body.moduleKey || null } : {}),
            ...(body.agentParticipantId !== undefined ? { agentParticipantId: body.agentParticipantId || null } : {}),
            ...(body.isGuest !== undefined ? { isGuest: body.isGuest } : {}),
            ...(body.customsRef !== undefined ? { customsRef: body.customsRef || null } : {}),
            ...(body.office !== undefined ? { office: body.office || null } : {}),
            ...(body.station !== undefined ? { station: body.station || null } : {}),
            ...(body.accountStationList !== undefined ? { accountStationList: body.accountStationList } : {}),
          },
        })
        // list-box semantics: a provided list REPLACES the stored one
        if (body.stations !== undefined) {
          await tx.userStation.deleteMany({ where: { userId: id } })
          const rows = [...new Set(body.stations)].map((station, i) => ({ userId: id, station, seq: i }))
          if (rows.length) await tx.userStation.createMany({ data: rows })
        }
        if (dutyInput !== undefined) {
          await tx.userDuty.deleteMany({ where: { userId: id } })
          if (dutyInput.length) {
            await tx.userDuty.createMany({ data: dutyInput.map((d) => ({ userId: id, code: d.code, permit: d.permit })) })
          }
        }
        return updated
      })

      await auditLog(caller, 'USER.UPDATE', 'User', user.username, {
        before: {
          name: before.name, email: before.email, role: before.role, participantId: before.participantId, active: before.active,
          employeeNo: before.employeeNo, jobTitle: before.jobTitle, station: before.station,
          stations: before.stations.map((s) => s.station), duties: before.duties.map((d) => `${d.code}:${d.permit}`),
        },
        after: { ...(body as Record<string, unknown>) },
      })
      const fresh = await db.user.findUnique({
        where: { id },
        include: {
          participant: { select: { code: true, name: true, type: true } },
          agentParticipant: { select: { code: true, name: true } },
          stations: { orderBy: { seq: 'asc' }, select: { station: true, seq: true } },
          duties: { orderBy: { code: 'asc' }, select: { code: true, permit: true } },
        },
      })
      const { passwordHash: _ph, ...safe } = fresh as typeof fresh & { passwordHash: string }
      return ok({ user: { ...safe, passwordSet: Boolean(_ph) } })
    } catch (e) {
      // P2002 = unique constraint (email) · map Prisma internals to a 409 the UI can show
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('That email is already used by another profile', 409)
      }
      throw e
    }
  })
}
