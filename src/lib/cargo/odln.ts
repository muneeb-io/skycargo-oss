/**
 * ODLN · Operational Damage Limits Notice (ICHM Appendix F, Edition 8)
 * and the ULD serviceability stage matrix (ICHM 9.4.1).
 *
 * The ICHM ODLN is a template: each ULD manufacturer publishes its own notice
 * filling the numeric limits (XXX) — two limits are fixed by the manual itself
 * (25.4 mm deflection for extrusions/roof sheet). Components are identified by
 * the official two-letter ODLN codes so the DB rows stay traceable to the notice.
 *
 * Complete serviceability check vs visual damage check per stage (App F matrix):
 *   PRIOR_BUILDUP     complete check (empty ULD)          — mandatory
 *   PRIOR_DISPATCH    visual                              — mandatory
 *   PRIOR_LOADING     visual                              — mandatory
 *   ON_UNLOAD         visual                              — mandatory
 *   AFTER_BREAKDOWN   complete (optional) + visual        — visual mandatory
 *   TRANSFER          complete (empty) + visual (loaded)  — mandatory (interline handover)
 *   INVENTORY         visual                              — mandatory
 *   INTERLINE         complete (empty) + visual (loaded)  — mandatory
 */

export const ODLN_CHECK_STAGES = [
  { code: 'PRIOR_BUILDUP', label: 'Prior to ULD build-up', complete: true, visual: false },
  { code: 'PRIOR_DISPATCH', label: 'Prior to dispatch to an aircraft', complete: false, visual: true },
  { code: 'PRIOR_LOADING', label: 'Prior to loading aboard an aircraft', complete: false, visual: true },
  { code: 'ON_UNLOAD', label: 'When unloading from an aircraft', complete: false, visual: true },
  { code: 'AFTER_BREAKDOWN', label: 'After ULD break-down', complete: 'optional', visual: true },
  { code: 'TRANSFER', label: 'Prior to transferring to/from storage', complete: 'optional', visual: true },
  { code: 'INVENTORY', label: 'During inventory check', complete: false, visual: true },
  { code: 'INTERLINE', label: 'Interline / interchange / handover between parties', complete: true, visual: true },
] as const

export type OdlnCheckStage = (typeof ODLN_CHECK_STAGES)[number]['code']
export type OdlnCheckResult = 'SERVICEABLE' | 'UNSERVICEABLE'

export const ODLN_STAGE_CODES = ODLN_CHECK_STAGES.map((s) => s.code)

/** Container components (ODES/OENP …) — code + scope + rule summary (paraphrased ICHM template). */
export const ODLN_COMPONENTS = [
  // ---- container ----
  { code: 'SB', kind: 'CONTAINER', component: 'Sheet', limits: 'No cracks/holes/indentations beyond manufacturer limit; no penetration into hollow chamber' },
  { code: 'EB', kind: 'CONTAINER', component: 'Extrusion', limits: 'No cracks/gouges beyond limit; max 25.4 mm bow/warp/deflection; no broken or missing parts' },
  { code: 'TB', kind: 'CONTAINER', component: 'Tie-Down', limits: 'No broken, cracked or deformed tie-down lips' },
  { code: 'FB', kind: 'CONTAINER', component: 'Fastener', limits: 'No more than manufacturer count of broken/loose/missing rivets; spacing between defects beyond limit = unserviceable' },
  { code: 'CB', kind: 'CONTAINER', component: 'Corner', limits: 'No deformed, broken or missing corner connections' },
  { code: 'CD', kind: 'CONTAINER', component: 'Curtain', limits: 'No holes beyond manufacturer size limit' },
  { code: 'LO', kind: 'CONTAINER', component: 'Lock', limits: 'No broken, loose or missing hardware/locks' },
  { code: 'WO', kind: 'CONTAINER', component: 'Webbing', limits: 'No damaged/worn-out restraint straps; no damaged/missing stitching' },
  // ---- pallet ----
  { code: 'PD', kind: 'PALLET', component: 'Panel', limits: 'Deflection must stay within original contour' },
  { code: 'HD', kind: 'PALLET', component: 'Hinge', limits: 'No broken, cracked, bent, loose or missing parts' },
  { code: 'SP', kind: 'PALLET', component: 'Sheet', limits: 'Holes/cracks per limit; spacing between defects per limit; no tears/holes near frame extrusions; max 25.4 mm roof sheet deflection' },
  { code: 'EP', kind: 'PALLET', component: 'Extrusion', limits: 'No cracks beyond limit; max 25.4 mm deflection; no broken, fractured or crushed stiffeners' },
  { code: 'FP', kind: 'PALLET', component: 'Fastener', limits: 'No more than manufacturer count of broken/loose/missing fasteners' },
  { code: 'CP', kind: 'PALLET', component: 'Gusset', limits: 'No broken, cracked, bent or loose corner gussets' },
  { code: 'WL', kind: 'PALLET', component: 'Welding', limits: 'No cracks in original weldings (welded frames only)' },
  { code: 'WP', kind: 'PALLET', component: 'Webbing', limits: 'No damaged, worn-out or missing pull-straps' },
  { code: 'TM', kind: 'PALLET', component: 'TSO marking', limits: 'In place and legible' },
] as const

/** 25.4 mm is the one numeric limit the ICHM template fixes itself (extrusion/roof deflection). */
export const ODLN_FIXED_LIMIT_CM = 2.54
