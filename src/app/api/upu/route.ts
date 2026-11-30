import { z } from 'zod'
import { db } from '@/lib/db'
import { handler, ok, fail, authorize, authorizeRead } from '@/lib/api'
import { nextSeq, createWithUniqueRef } from '@/lib/refs'
import { upuDispatchNo, validateUpuItem, UPU_CLASS_RULES, UPU_DISPATCH_FLOW, UPU_PROHIBITED_HIGHLIGHTS, upuClassRule, UPU_ITEM_FLOW } from '@/lib/cargo/upu-rules'
import { isValidS10, looksLikeImpc } from '@/lib/cargo/upu-rules'

/**
 * UPU POSTAL MAIL MODULE
 * ("1 key open to dia he nai tum ny UPU postal mail or un k rules")
 *
 * GET  /api/upu          · dispatches + items + the UPU rules pack
 *                          (class weight limits, CN22/CN23 policy,
 *                          prohibited-articles highlights, lifecycle)
 * POST /api/upu          · actions:
 *     create-dispatch    · open a mail dispatch (CN 38 dossier)
 *     add-item           · add a mail item with S10 + CN22/CN23 checks
 *     patch-dispatch     · advance the dispatch lifecycle status
 *     patch-item         · advance/annotate an item (event trail)
 */

export async function GET(req: Request) {
  return handler(async () => {
    authorizeRead(req, 'awb.read')
    const url = new URL(req.url)
    const status = url.searchParams.get('status')
    const mailClass = url.searchParams.get('mailClass')
    const q = url.searchParams.get('q')?.trim()

    const dispatches = await db.upuDispatch.findMany({
      where: {
        ...(status && status !== 'ALL' ? { status } : {}),
        ...(mailClass && mailClass !== 'ALL' ? { mailClass } : {}),
        ...(q ? { OR: [{ dispatchNo: { contains: q } }, { originOe: { contains: q } }, { destOe: { contains: q } }, { flightNo: { contains: q } }] } : {}),
      },
      include: { items: true, _count: { select: { items: true } } },
      orderBy: { dispatchDate: 'desc' },
      take: 120,
    })

    const counters = await db.upuDispatch.groupBy({ by: ['status'], _count: true, _sum: { totalItems: true, totalWeightKg: true } })
    const summary = Object.fromEntries(counters.map((c) => [c.status, c._count])) as Record<string, number>

    return ok({
      dispatches,
      summary: {
        total: dispatches.length,
        items: dispatches.reduce((s, d) => s + d._count.items, 0),
        weightKg: Math.round(dispatches.reduce((s, d) => s + d.totalWeightKg, 0)),
        ...summary,
      },
      rules: {
        classes: UPU_CLASS_RULES,
        dispatchFlow: UPU_DISPATCH_FLOW,
        itemFlow: UPU_ITEM_FLOW,
        prohibited: UPU_PROHIBITED_HIGHLIGHTS,
      },
    })
  })
}

const dispatchSchema = z.object({
  action: z.literal('create-dispatch'),
  mailClass: z.enum(['LETTER', 'EMS', 'PARCEL', 'IAPS']),
  category: z.enum(['A', 'B']).default('A'),
  originOe: z.string().min(4).max(6),
  destOe: z.string().min(4).max(6),
  originPost: z.string().max(3).optional(),
  destPost: z.string().max(3).optional(),
  flightId: z.string().optional(),
  dispatchDate: z.string().optional(),
  sealNo: z.string().max(40).optional(),
  bagCount: z.number().int().min(1).max(500).default(1),
  remarks: z.string().max(300).optional(),
})

const itemSchema = z.object({
  action: z.literal('add-item'),
  dispatchId: z.string().min(1),
  itemId: z.string().min(6).max(20),
  weightG: z.number().int().min(0).max(100000),
  dimsCm: z.string().max(20).optional(),
  addressee: z.string().max(120).default(''),
  senderName: z.string().max(120).default(''),
  senderAddress: z.string().max(300).default(''),
  contentsDescription: z.string().max(300).default(''),
  declaredValueSdr: z.number().min(0).max(100000).default(0),
  cn22Url: z.boolean().default(false),
  cn23Form: z.boolean().default(false),
  insured: z.boolean().default(false),
  remarks: z.string().max(300).optional(),
})

const dispatchPatchSchema = z.object({
  action: z.literal('patch-dispatch'),
  id: z.string().min(1),
  status: z.enum(['PREPARED', 'TENDERED', 'LOADED', 'IN_TRANSIT', 'ARRIVED', 'DELIVERED', 'RETURNED']),
  sealNo: z.string().max(40).optional(),
  flightId: z.string().optional(),
  flightNo: z.string().max(10).optional(),
  remarks: z.string().max(300).optional(),
})

const itemPatchSchema = z.object({
  action: z.literal('patch-item'),
  id: z.string().min(1),
  status: z.enum(['POSTED', 'DISPATCHED', 'ARRIVED', 'DELIVERED', 'RETURNED', 'DAMAGED', 'LOST']),
  office: z.string().max(6).optional(),
  dutyPaid: z.boolean().optional(),
  remarks: z.string().max(300).optional(),
})

const bodySchema = z.discriminatedUnion('action', [dispatchSchema, itemSchema, dispatchPatchSchema, itemPatchSchema])

export async function POST(req: Request) {
  return handler(async () => {
    const caller = authorize(req, 'awb.status') // GHA / airline staff operate the mail room
    const body = bodySchema.parse(await req.json())

    // ---------- create dispatch ----------
    if (body.action === 'create-dispatch') {
      if (!looksLikeImpc(body.originOe) || !looksLikeImpc(body.destOe)) {
        return fail('Exchange-office codes must be IMPC format (e.g. PKLHE / AEDXB)', 422)
      }
      const flightId = body.flightId || null
      let flightNo: string | null = null
      if (flightId) {
        const flight = await db.flight.findUnique({ where: { id: flightId }, select: { flightNo: true } })
        if (!flight) return fail('Flight not found', 404)
        flightNo = flight.flightNo
      }
      const dispatch = await createWithUniqueRef(
        () => nextSeq(db, 'upu_dispatch'),
        (seq) => upuDispatchNo(body.originOe, body.destOe, seq),
        (dispatchNo) =>
          db.upuDispatch.create({
            data: {
              dispatchNo,
              mailClass: body.mailClass,
              category: body.category,
              originOe: body.originOe.toUpperCase(),
              destOe: body.destOe.toUpperCase(),
              originPost: body.originPost?.toUpperCase() ?? '',
              destPost: body.destPost?.toUpperCase() ?? '',
              flightId,
              flightNo,
              dispatchDate: body.dispatchDate ? new Date(body.dispatchDate) : new Date(),
              sealNo: body.sealNo ?? null,
              bagCount: body.bagCount,
              status: 'PREPARED',
              remarks: body.remarks ?? '',
              createdBy: caller.username,
            },
          }),
      )
      await db.auditLog.create({
        data: { userId: caller.username ?? 'system', action: 'UPU_DISPATCH_CREATE', entity: 'UpuDispatch', entityId: dispatch.dispatchNo, detail: `${body.mailClass} cat-${body.category} ${body.originOe}→${body.destOe}` },
      })
      return ok({ dispatch })
    }

    // ---------- add item (with UPU rule validation) ----------
    if (body.action === 'add-item') {
      const dispatch = await db.upuDispatch.findUnique({ where: { id: body.dispatchId } })
      if (!dispatch) return fail('Dispatch not found', 404)
      if (['ARRIVED', 'DELIVERED', 'RETURNED'].includes(dispatch.status)) {
        return fail(`Dispatch is ${dispatch.status} · items can only be added before arrival`, 409)
      }
      const itemId = body.itemId.trim().toUpperCase()
      const s10ok = isValidS10(itemId)
      if (!s10ok && !/^[A-Z0-9-]{6,20}$/.test(itemId)) {
        return fail('Item ID must be a 13-char S10 identifier (RR123456789PK) or an internal barcode', 422)
      }
      const validation = validateUpuItem({
        mailClass: dispatch.mailClass,
        weightG: body.weightG,
        dimsCm: body.dimsCm,
        contentsDescription: body.contentsDescription,
        declaredValueSdr: body.declaredValueSdr,
        cn22Url: body.cn22Url,
        cn23Form: body.cn23Form,
      })
      if (!validation.ok) return fail(validation.errors.join(' · '), 422)

      const item = await db.upuMailItem.create({
        data: {
          dispatchId: dispatch.id,
          itemId,
          mailClass: dispatch.mailClass,
          category: dispatch.category,
          weightG: body.weightG,
          dimsCm: body.dimsCm ?? null,
          addressee: body.addressee,
          senderName: body.senderName,
          senderAddress: body.senderAddress,
          contentsDescription: body.contentsDescription,
          declaredValueSdr: body.declaredValueSdr,
          cn22Url: body.cn22Url,
          cn23Form: body.cn23Form,
          insured: body.insured,
          status: 'POSTED',
          eventLog: JSON.stringify([{ event: 'POSTED', office: dispatch.originOe, at: new Date().toISOString() }]),
          remarks: body.remarks ?? '',
        },
      })
      await db.upuDispatch.update({
        where: { id: dispatch.id },
        data: { totalItems: { increment: 1 }, totalWeightKg: { increment: body.weightG / 1000 } },
      })
      await db.auditLog.create({
        data: { userId: caller.username ?? 'system', action: 'UPU_ITEM_ADD', entity: 'UpuMailItem', entityId: item.itemId, detail: `${item.weightG}g on ${dispatch.dispatchNo}${validation.warnings.length ? ` · warnings: ${validation.warnings.join('; ')}` : ''}` },
      })
      return ok({ item, warnings: validation.warnings })
    }

    // ---------- patch dispatch ----------
    if (body.action === 'patch-dispatch') {
      const dispatch = await db.upuDispatch.findUnique({ where: { id: body.id } })
      if (!dispatch) return fail('Dispatch not found', 404)
      const updated = await db.upuDispatch.update({
        where: { id: dispatch.id },
        data: {
          status: body.status,
          ...(body.sealNo !== undefined ? { sealNo: body.sealNo } : {}),
          ...(body.flightId ? { flightId: body.flightId } : {}),
          ...(body.flightNo ? { flightNo: body.flightNo } : {}),
          ...(body.remarks !== undefined ? { remarks: body.remarks } : {}),
        },
      })
      // cascade the item trail for arrival/delivery of the whole dispatch
      if (body.status === 'ARRIVED' || body.status === 'DELIVERED') {
        const items = await db.upuMailItem.findMany({ where: { dispatchId: dispatch.id, status: { in: ['POSTED', 'DISPATCHED'] } } })
        for (const item of items) {
          const log = JSON.parse(item.eventLog ?? '[]') as Array<{ event: string; office?: string; at: string }>
          log.push({ event: body.status, office: dispatch.destOe, at: new Date().toISOString() })
          await db.upuMailItem.update({ where: { id: item.id }, data: { status: body.status === 'ARRIVED' ? 'ARRIVED' : 'DELIVERED', eventLog: JSON.stringify(log) } })
        }
      }
      await db.auditLog.create({
        data: { userId: caller.username ?? 'system', action: 'UPU_DISPATCH_STATUS', entity: 'UpuDispatch', entityId: dispatch.dispatchNo, detail: `${dispatch.status} → ${body.status}` },
      })
      return ok({ dispatch: updated })
    }

    // ---------- patch item ----------
    const item = await db.upuMailItem.findUnique({ where: { id: body.id } })
    if (!item) return fail('Item not found', 404)
    const log = JSON.parse(item.eventLog ?? '[]') as Array<{ event: string; office?: string; at: string }>
    log.push({ event: body.status, office: body.office, at: new Date().toISOString() })
    const updated = await db.upuMailItem.update({
      where: { id: item.id },
      data: {
        status: body.status,
        eventLog: JSON.stringify(log),
        ...(body.dutyPaid !== undefined ? { dutyPaid: body.dutyPaid } : {}),
        ...(body.remarks !== undefined ? { remarks: body.remarks } : {}),
      },
    })
    await db.auditLog.create({
      data: { userId: caller.username ?? 'system', action: 'UPU_ITEM_STATUS', entity: 'UpuMailItem', entityId: item.itemId, detail: `${item.status} → ${body.status}${body.office ? ` @ ${body.office}` : ''}` },
    })
    return ok({ item: updated })
  })
}
