// ============================================================
// DUTY CODES · catalog management (Cargospot Options > Admin > Duty Codes)
//
// Authority model (Admin Guide, DUTY_CODE_CTRL):
//   GET    · any role holding user.read (the screen shows the catalog)
//   WRITE  · ADMIN, or a user holding duty DUTY_CODE_CTRL with permit ≥ 2
//            (permit 0 = read-only, permit 1 = edit with restrictions —
//            assignment only, permit ≥ 2 = catalog maintenance, permit 9 =
//            unrestricted). Codes are validated against the Cargospot
//            shape; GROUP kind rows may declare member codes.
// Every mutation is audit-logged (who/what/when) like all other routes.
// ============================================================
import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, authorize, authorizeRead, AppError } from '@/lib/api'
import { getCaller } from '@/lib/auth'
import { auditLog } from '@/lib/audit'
import { classifyDutyCode, validateDutyCodeInput, requireDuty, MAX_PERMIT } from '@/lib/cargo/duty'

const upsertSchema = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  remarks: z.string().max(4000).optional().nullable(),
  active: z.boolean().optional(),
  members: z.array(z.object({ memberCode: z.string().min(1).max(40), permit: z.number().int().min(0).max(MAX_PERMIT) })).max(60).optional(),
})

/** Catalog authority: ADMIN or DUTY_CODE_CTRL permit ≥ 2. */
async function catalogManager(req: Request) {
  const caller = getCaller(req)
  await requireDuty(caller, 'DUTY_CODE_CTRL', 2)
  return caller
}

/** GET /api/duty-codes · full catalog + group membership. */
export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'user.read')
    const [codes, members] = await Promise.all([
      db.dutyCode.findMany({ orderBy: { code: 'asc' } }),
      db.groupDutyMember.findMany({ orderBy: [{ groupCode: 'asc' }, { memberCode: 'asc' }] }),
    ])
    return ok({ codes, members })
  })
}

/** POST /api/duty-codes · create a catalog entry (ADMIN / permit ≥ 2). */
export async function POST(req: Request) {
  return handler(async () => {
    const caller = await catalogManager(req)
    const body = upsertSchema.parse(await req.json())
    const v = validateDutyCodeInput(body.code)
    if (!v.ok) throw new AppError(v.error, 422)
    const meta = classifyDutyCode(v.value)
    const created = await db.dutyCode.create({
      data: {
        code: v.value,
        name: body.name,
        kind: meta.kind,
        clientTag: meta.clientTag,
        superOnly: meta.superOnly,
        remarks: body.remarks ?? null,
        source: 'CORE',
        active: body.active ?? true,
      },
    })
    if (meta.kind === 'GROUP' && body.members?.length) {
      // note: SQLite createMany has no skipDuplicates — unique[groupCode,
      // memberCode] still guards duplicates at commit time
      await db.groupDutyMember.createMany({
        data: body.members.map((m) => ({ groupCode: v.value, memberCode: m.memberCode, permit: m.permit })),
      })
    }
    await auditLog(caller, 'DUTYCODE.CREATE', 'DutyCode', created.code, { kind: meta.kind, superOnly: meta.superOnly })
    return ok({ code: created }, 201)
  })
}

/** PATCH /api/duty-codes?code=... · rename / remarks / active / members. */
export async function PATCH(req: Request) {
  return handler(async () => {
    const caller = await catalogManager(req)
    const code = new URL(req.url).searchParams.get('code')
    if (!code) throw new AppError('code query parameter is required', 422)
    const body = upsertSchema.partial().parse(await req.json())
    const existing = await db.dutyCode.findUnique({ where: { code } })
    if (!existing) throw new AppError('Duty code not found', 404)
    // kind/superOnly are DERIVED from the code prefix — never client-writable
    const updated = await db.dutyCode.update({
      where: { code },
      data: { name: body.name ?? existing.name, remarks: body.remarks ?? existing.remarks, active: body.active ?? existing.active },
    })
    if (body.members) {
      if (existing.kind !== 'GROUP') throw new AppError('Only GROUP duties (.prefix) carry member codes', 422)
      await db.groupDutyMember.deleteMany({ where: { groupCode: code } })
      if (body.members.length) {
        await db.groupDutyMember.createMany({
          data: body.members.map((m) => ({ groupCode: code, memberCode: m.memberCode, permit: m.permit })),
        })
      }
    }
    await auditLog(caller, 'DUTYCODE.UPDATE', 'DutyCode', code, { name: updated.name, active: updated.active })
    return ok({ code: updated })
  })
}

/** DELETE /api/duty-codes?code=... · retire a catalog entry (ADMIN / permit ≥ 2). */
export async function DELETE(req: Request) {
  return handler(async () => {
    const caller = await catalogManager(req)
    const code = new URL(req.url).searchParams.get('code')
    if (!code) throw new AppError('code query parameter is required', 422)
    const inUse = await db.userDuty.count({ where: { code } })
    if (inUse > 0) {
      // Cargospot parity: assigned duties are deactivated, never hard-deleted
      await db.dutyCode.update({ where: { code }, data: { active: false } })
      await auditLog(caller, 'DUTYCODE.RETIRE', 'DutyCode', code, { inUse })
      return ok({ code, retired: true, inUse })
    }
    await db.dutyCode.delete({ where: { code } })
    await db.groupDutyMember.deleteMany({ where: { groupCode: code } })
    await db.groupDutyMember.deleteMany({ where: { memberCode: code } })
    await auditLog(caller, 'DUTYCODE.DELETE', 'DutyCode', code, null)
    return ok({ code, deleted: true })
  })
}
