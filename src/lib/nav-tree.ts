/**
 * SIDEBAR MENU MODEL · pure functions for the grouped nav tree.
 *
 * User spec ("auto extend or retract"): the classic menu behaviour —
 *  1. AUTO-EXTEND  · navigating to a screen opens its whole parent chain so
 *     the highlighted item is always visible (click, #/hash deep-link or
 *     restored session all behave the same).
 *  2. AUTO-RETRACT · opening one branch collapses its siblings — one of
 *     Operations/Finance/Admin open at a time, and within Operations one of
 *     Export/Import/Flights & LC. Closing a branch never touches siblings.
 *
 * Kept framework-free so bun tests run against the exact logic the UI uses.
 */
export type NavLeaf = { id: string; label?: string }
export type NavSubgroup<I = unknown> = { id: string; label: string; icon: I; items: NavLeaf[] }
export type NavGroup<I = unknown> = {
  type: 'group'
  id: string
  label: string
  icon: I
  items: NavLeaf[]
  subgroups: NavSubgroup<I>[]
}
export type NavNode<I = unknown> = { type: 'item'; id: string; label?: string } | NavGroup<I>

/** Ids of every group/subgroup that CONTAINS this leaf (its menu path). */
export function ancestorsOf(tree: NavNode[], id: string): string[] {
  const out: string[] = []
  for (const node of tree) {
    if (node.type !== 'group') continue
    const inSub = node.subgroups.find((sg) => sg.items.some((l) => l.id === id))
    if (node.items.some((l) => l.id === id) || inSub) out.push(node.id)
    if (inSub) out.push(inSub.id)
  }
  return out
}

/** Sibling ids of a group within the tree (roots are siblings of each other). */
function siblingsOf(tree: NavNode[], id: string): string[] {
  for (const node of tree) {
    if (node.type !== 'group') continue
    if (node.id === id) return tree.filter((n) => n.type === 'group').map((n) => (n as NavGroup).id)
    const sub = node.subgroups.map((sg) => sg.id)
    if (sub.includes(id)) return sub
  }
  return []
}

/**
 * ACCORDION toggle · `accordionNext(prev, id, tree)` returns the next
 * open-state map. Opening a branch retracts its siblings; closing never does.
 */
export function accordionNext(
  prev: Record<string, boolean>,
  id: string,
  tree: NavNode[],
): Record<string, boolean> {
  const next: Record<string, boolean> = { ...prev, [id]: !prev[id] }
  if (next[id]) {
    for (const sib of siblingsOf(tree, id)) if (sib !== id) next[sib] = false
  }
  return next
}

/**
 * AUTO-EXTEND · returns the next state opening the full parent chain of the
 * active leaf, or NULL when nothing must change (pure no-op → no re-render).
 */
export function autoExtendNext(
  prev: Record<string, boolean>,
  id: string,
  tree: NavNode[],
): Record<string, boolean> | null {
  const chain = ancestorsOf(tree, id)
  if (chain.length === 0) return null
  if (chain.every((g) => prev[g])) return null
  const next: Record<string, boolean> = { ...prev }
  for (const g of chain) next[g] = true
  return next
}
