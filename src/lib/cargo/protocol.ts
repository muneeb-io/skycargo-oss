// ============================================================
// Outbound protocol selection · admin-controlled runtime setting
// ------------------------------------------------------------
// Open-source deployments differ: some partners still live on
// SITA Type B (Cargo-IMP), others have moved to IATA ONE Record.
// The active choice is a DB-backed Setting (Admin → Protocol tab)
// so an operator can switch at runtime without a rebuild.
// Default = CIMP: legacy Type B behaviour is preserved until the
// administrator opts into ONE Record (backend-first setting, per
// spec · never a main-menu toggle).
// ============================================================
import { db } from '@/lib/db'
import { buildAwbGraph } from '@/lib/cargo/onerecord'
import { PROTOCOL_MODES, type ProtocolMode } from '@/lib/cargo/constants'

// re-exported from the client-safe constants module (single source of truth)
export { PROTOCOL_MODES }
export type { ProtocolMode }

const KEY = 'protocol_mode'

/** Read the active protocol mode (DB Setting row > CIMP default). */
export async function getProtocolMode(): Promise<ProtocolMode> {
  try {
    const row = await db.setting.findUnique({ where: { key: KEY } })
    if (row && isValidProtocolMode(row.value)) return row.value
  } catch {
    // table missing (pre-migration DB) → safe default, never block ops
  }
  return 'CIMP'
}

export function isValidProtocolMode(v: string): v is ProtocolMode {
  return (PROTOCOL_MODES as readonly string[]).includes(v)
}

/** Should outbound messages flow over SITA Type B (Cargo-IMP)? */
export function wantsCimp(mode: ProtocolMode): boolean {
  return mode === 'CIMP' || mode === 'BOTH'
}

/** Should business events publish as ONE Record JSON-LD objects? */
export function wantsOneRecord(mode: ProtocolMode): boolean {
  return mode === 'ONE_RECORD' || mode === 'BOTH'
}

/** MessageLog channel label for the active mode. */
export function channelFor(mode: ProtocolMode): string {
  if (mode === 'ONE_RECORD') return 'ONE_RECORD'
  if (mode === 'BOTH') return 'SITA+ONE_RECORD'
  return 'SITA'
}

/**
 * Materialise ONE Record objects (Waybill + Piece + standalone
 * LogisticsEvents) for an AWB. Shared by POST /api/onerecord and the
 * auto-publish path used when the admin's protocol mode includes
 * ONE Record · one behaviour, one code path.
 */
export async function syncAwbToOneRecord(awbNumber: string, actor: string | null = 'system') {
  const awb = await db.awb.findUnique({
    where: { number: awbNumber },
    include: { statusEvents: { orderBy: { eventTime: 'asc' } } },
  })
  if (!awb) throw new Error(`AWB ${awbNumber} not found`)

  const graph = buildAwbGraph(awb, awb.statusEvents)
  const waybill = await db.oneRecordObject.upsert({
    where: { uri: graph.waybill.uri },
    create: {
      uri: graph.waybill.uri, type: 'Waybill',
      payload: JSON.stringify(graph.waybill.payload), awbNumber: awb.number,
    },
    update: { payload: JSON.stringify(graph.waybill.payload), version: { increment: 1 } },
  })
  const piece = await db.oneRecordObject.upsert({
    where: { uri: graph.piece.uri },
    create: {
      uri: graph.piece.uri, type: 'Piece',
      payload: JSON.stringify(graph.piece.payload), awbNumber: awb.number,
    },
    update: { payload: JSON.stringify(graph.piece.payload), version: { increment: 1 } },
  })
  // standalone LogisticsEvent objects (ONE Record v2 pattern)
  for (const evt of graph.timeline as Array<{ eventCode: string; eventDate: string }>) {
    const uri = `${graph.waybill.uri}/events/${evt.eventCode}-${new Date(evt.eventDate).getTime()}`
    await db.oneRecordObject.upsert({
      where: { uri },
      create: { uri, type: 'LogisticsEvent', payload: JSON.stringify(evt), awbNumber: awb.number },
      update: { payload: JSON.stringify(evt) },
    })
  }
  await db.auditLog.create({
    data: {
      userId: actor ?? 'system', action: 'ONERECORD_SYNC', entity: 'Waybill',
      entityId: awb.number, detail: `ONE Record objects synced for ${awb.number}`,
    },
  })
  return {
    waybill: { uri: waybill.uri, version: waybill.version },
    piece: { uri: piece.uri, version: piece.version },
    events: graph.timeline.length,
  }
}
