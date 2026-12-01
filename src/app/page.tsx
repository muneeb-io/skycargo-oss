'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import type { LucideIcon } from 'lucide-react'
import { LayoutDashboard, ClipboardList, FileText, Plane, Warehouse, Boxes, Container, Tags, RadioTower, Settings, PlaneTakeoff, Menu, Radar, ReceiptText, ShieldCheck, BarChart3, Wallet, MapPin, PackageCheck, SlidersHorizontal, UserCog, UsersRound, Mailbox, Mail, ScrollText, Waypoints, PlaneLanding, PackageSearch, ClipboardCheck, Gauge, Calculator, FileSearch, Banknote, PenLine, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { DEMO_USERS, loadSession, clearSession, api, type DemoUser } from '@/components/cargo/client-api'
import { HelpButton } from '@/components/cargo/help-ui'
import { ChangePasswordDialog } from '@/components/cargo/ChangePasswordDialog'
import { CustomizeMenu } from '@/components/cargo/CustomizeMenu'
import { PagePresenceBar } from '@/components/cargo/PagePresenceBar'
import { InternetStatus } from '@/components/cargo/internet-status'
import { ThemeToggle } from '@/components/cargo/ThemeToggle'
import { TimeModeSelect } from '@/components/cargo/time-mode'
import { usePagePrefs } from '@/components/cargo/usePagePrefs'
import { initSyncBus, onDataInvalidated } from '@/components/cargo/sync-bus'
import { CARRIER, MODULE_ACCESS, can } from '@/lib/cargo/constants'
import { accordionNext, autoExtendNext, type NavGroup, type NavLeaf, type NavNode } from '@/lib/nav-tree'
import { ShieldAlert, Star, Loader2, LogOut } from 'lucide-react'

// ============================================================
// PERF (fast loading): route-level code splitting. Every module
// ships as its OWN JS chunk, fetched on first open and cached by
// the browser (immutable _next/static headers) + the service
// worker afterwards. The initial payload drops from ~1.8 MB to
// the shell + the landing chunk only — that is what makes a slow
// connection load like a local server. UI/UX is unchanged: the
// skeleton below only shows while a chunk is in flight.
// ============================================================
const loading = () => (
  <div className="space-y-3" aria-busy="true">
    <div className="flex flex-wrap gap-2">
      <Skeleton className="h-8 w-44" />
      <Skeleton className="h-8 w-24" />
      <Skeleton className="h-8 w-24" />
      <Skeleton className="ml-auto h-8 w-28" />
    </div>
    <Skeleton className="h-20 w-full" />
    <div className="grid gap-3 md:grid-cols-3">
      <Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-40" />
    </div>
    <Skeleton className="h-60 w-full" />
  </div>
)

const Dashboard = dynamic(() => import('@/components/cargo/Dashboard').then((m) => ({ default: m.Dashboard })), { loading })
const LiveTracking = dynamic(() => import('@/components/cargo/LiveTracking').then((m) => ({ default: m.LiveTracking })), { loading })
const Bookings = dynamic(() => import('@/components/cargo/Bookings').then((m) => ({ default: m.Bookings })), { loading })
const AwbModule = dynamic(() => import('@/components/cargo/Awb').then((m) => ({ default: m.AwbModule })), { loading })
const ExportAcceptance = dynamic(() => import('@/components/cargo/ExportAcceptance').then((m) => ({ default: m.ExportAcceptance })), { loading })
const StockModule = dynamic(() => import('@/components/cargo/Stock').then((m) => ({ default: m.StockModule })), { loading })
const Flights = dynamic(() => import('@/components/cargo/Flights').then((m) => ({ default: m.Flights })), { loading })
const MovementControl = dynamic(() => import('@/components/cargo/FlightMovementControl').then((m) => ({ default: m.FlightMovementControl })), { loading })
const AircraftProfiles = dynamic(() => import('@/components/cargo/AircraftProfiles').then((m) => ({ default: m.AircraftProfiles })), { loading })
const TerminalOps = dynamic(() => import('@/components/cargo/TerminalOps').then((m) => ({ default: m.TerminalOps })), { loading })
const Ulds = dynamic(() => import('@/components/cargo/Ulds').then((m) => ({ default: m.Ulds })), { loading })
const UldAssignment = dynamic(() => import('@/components/cargo/UldAssignment').then((m) => ({ default: m.UldAssignment })), { loading })
const Rates = dynamic(() => import('@/components/cargo/Rates').then((m) => ({ default: m.Rates })), { loading })
const BillingModule = dynamic(() => import('@/components/cargo/Billing').then((m) => ({ default: m.BillingModule })), { loading })
const ComplianceModule = dynamic(() => import('@/components/cargo/Compliance').then((m) => ({ default: m.ComplianceModule })), { loading })
const Messaging = dynamic(() => import('@/components/cargo/Messaging').then((m) => ({ default: m.Messaging })), { loading })
const ReportsModule = dynamic(() => import('@/components/cargo/Reports').then((m) => ({ default: m.ReportsModule })), { loading })
const Notifications = dynamic(() => import('@/components/cargo/Notifications').then((m) => ({ default: m.Notifications })), { loading })
const UpuMail = dynamic(() => import('@/components/cargo/UpuMail').then((m) => ({ default: m.UpuMail })), { loading })
const AuditHistory = dynamic(() => import('@/components/cargo/AuditHistory').then((m) => ({ default: m.AuditHistory })), { loading })
const StaffUsers = dynamic(() => import('@/components/cargo/StaffUsers').then((m) => ({ default: m.StaffUsers })), { loading })
const AgentUsers = dynamic(() => import('@/components/cargo/AgentUsers').then((m) => ({ default: m.AgentUsers })), { loading })
const Admin = dynamic(() => import('@/components/cargo/Admin').then((m) => ({ default: m.Admin })), { loading })
// Operations menu split (Export / Import) + Finance menu — new screens that
// reuse the same transaction components where one exists (Booking ↔ Bookings,
// Delivery ↔ TerminalOps, Invoicing ↔ GeneralInvoice) and ship as their own
// chunk where the screen is new (verification, arrival, import, check-in,
// cash desk, credit control, CRA).
const AwbVerification = dynamic(() => import('@/components/cargo/AwbVerification').then((m) => ({ default: m.AwbVerification })), { loading })
const ArrivalModule = dynamic(() => import('@/components/cargo/Arrival').then((m) => ({ default: m.Arrival })), { loading })
const ImportAwbModule = dynamic(() => import('@/components/cargo/ImportAwb').then((m) => ({ default: m.ImportAwb })), { loading })
const FlightCheckinModule = dynamic(() => import('@/components/cargo/FlightCheckin').then((m) => ({ default: m.FlightCheckin })), { loading })
const CashReceivingModule = dynamic(() => import('@/components/cargo/CashReceiving').then((m) => ({ default: m.CashReceiving })), { loading })
const CreditLimitsModule = dynamic(() => import('@/components/cargo/CreditLimits').then((m) => ({ default: m.CreditLimits })), { loading })
const CraModule = dynamic(() => import('@/components/cargo/CraModule').then((m) => ({ default: m.CraModule })), { loading })
const GeneralInvoice = dynamic(() => import('@/components/cargo/GeneralInvoice').then((m) => ({ default: m.GeneralInvoiceTab })), { loading })

// Hover/focus prefetch: the SAME importers the dynamic() wrappers use, so
// touching a sidebar row starts fetching its chunk before the click lands —
// module switching feels instant on slow networks. Zero cost until hover.
const MODULE_IMPORTERS: Partial<Record<string, () => Promise<unknown>>> = {
  dashboard: () => import('@/components/cargo/Dashboard'),
  tracking: () => import('@/components/cargo/LiveTracking'),
  bookings: () => import('@/components/cargo/Bookings'),
  awb: () => import('@/components/cargo/Awb'),
  acceptance: () => import('@/components/cargo/ExportAcceptance'),
  stock: () => import('@/components/cargo/Stock'),
  flights: () => import('@/components/cargo/Flights'),
  movement: () => import('@/components/cargo/FlightMovementControl'),
  aircraft: () => import('@/components/cargo/AircraftProfiles'),
  ops: () => import('@/components/cargo/TerminalOps'),
  ulds: () => import('@/components/cargo/Ulds'),
  'uld-assignment': () => import('@/components/cargo/UldAssignment'),
  rates: () => import('@/components/cargo/Rates'),
  billing: () => import('@/components/cargo/Billing'),
  compliance: () => import('@/components/cargo/Compliance'),
  messaging: () => import('@/components/cargo/Messaging'),
  reports: () => import('@/components/cargo/Reports'),
  notifications: () => import('@/components/cargo/Notifications'),
  upu: () => import('@/components/cargo/UpuMail'),
  audit: () => import('@/components/cargo/AuditHistory'),
  'user-accounts': () => import('@/components/cargo/StaffUsers'),
  'agent-users': () => import('@/components/cargo/AgentUsers'),
  admin: () => import('@/components/cargo/Admin'),
  // Operations / Finance menu entries (aliases point at the same chunks —
  // one fetch serves both menu paths)
  booking: () => import('@/components/cargo/Bookings'),
  'booking-update': () => import('@/components/cargo/Bookings'),
  'awb-verification': () => import('@/components/cargo/AwbVerification'),
  arrival: () => import('@/components/cargo/Arrival'),
  'import-awb': () => import('@/components/cargo/ImportAwb'),
  'flight-checkin': () => import('@/components/cargo/FlightCheckin'),
  delivery: () => import('@/components/cargo/TerminalOps'),
  'general-invoice': () => import('@/components/cargo/GeneralInvoice'),
  'cash-receiving': () => import('@/components/cargo/CashReceiving'),
  'credit-limits': () => import('@/components/cargo/CreditLimits'),
  cra: () => import('@/components/cargo/CraModule'),
}
const prefetchModule = (id: string) => { MODULE_IMPORTERS[id]?.().catch(() => {}) }

const MODULES = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, hint: 'KPIs & traffic' },
  { id: 'tracking', label: 'Live Tracking', icon: Radar, hint: 'Real-time board · socket.io · customs alerts' },
  // Bookings (legacy hash target, kept registered for deep links) and the
  // two Operations-menu entries that share its component:
  //   booking        → entry form (New Booking)
  //   booking-update → amendable reservation list (Current Booking)
  { id: 'bookings', label: 'Bookings', icon: ClipboardList, hint: 'Reservation table & capacity' },
  { id: 'booking', label: 'Booking', icon: ClipboardList, hint: 'New booking entry · space, rate quote, SHC' },
  { id: 'booking-update', label: 'Update Booking', icon: PenLine, hint: 'Amend booked shipments before Full AWB & FOH' },
  { id: 'awb', label: 'Full AWB', icon: FileText, hint: 'e-AWB, FWB, CCA, FHL, houses, edit-locks' },
  { id: 'upu', label: 'Postal Mail Booking', icon: Mailbox, hint: 'UPU postal carriage · CN 38 dispatches, S10 items' },
  { id: 'rates', label: 'Pricing & Other Charges', icon: Tags, hint: 'M/N/Q tariff, contracts, rating engine' },
  { id: 'awb-verification', label: 'AWB Verification', icon: FileSearch, hint: '600a elements · status chain · charges math' },
  { id: 'arrival', label: 'Arrival', icon: PlaneLanding, hint: 'Inbound flights · declare arrival, release import' },
  { id: 'import-awb', label: 'Import AWB', icon: PackageSearch, hint: 'Import pipeline at station · RCF → NFD → DLV' },
  { id: 'flight-checkin', label: 'Flight Check-in', icon: ClipboardCheck, hint: 'Pre-departure cargo check · doc-pipeline blockers' },
  { id: 'delivery', label: 'Delivery', icon: PackageCheck, hint: 'Delivery orders · release, charges, DO print' },
  { id: 'general-invoice', label: 'General Invoice', icon: ScrollText, hint: 'Free-form station invoices · lines, tax, print' },
  // Export Acceptance: BKD -> FOH -> RCS workflow · the FWB-fed AWB is
  // physically checked (Rcv. pieces/weight/volume, security) and accepted;
  // each transition emits the FSU/FOH · FSU/RCS C-IMP messages.
  { id: 'acceptance', label: 'Export Acceptance', icon: PackageCheck, hint: 'FOH / RCS acceptance · FWB feed · FSU-FOH/RCS out' },
  { id: 'stock', label: 'AWB Stock', icon: Wallet, hint: 'Stock allocation, utilization, low-stock alerts' },
  { id: 'flights', label: 'Flights', icon: Plane, hint: 'SSIM, manifest, NOTOC, load plan' },
  // Flight Movement Control: the CLASSIC tails x timeline board · left column
  // = aircraft tails (rotation-planned), top = the time axis, the red NOW
  // line moves with the clock, clicking a leg opens cargo booked · doc
  // pipeline (BKD/FOH/PRE/MAN/DEP) · revenue · connections · irregularities.
  { id: 'movement', label: 'Flight Movement', icon: Waypoints, hint: 'Tails × timeline board · connections, irregularities, revenue' },
  // Aircraft Profiling: the DEFAULT-config screen for the fleet · capacity
  // plan (default / free-sale / FFR / full), overbooking, ULD types and the
  // deck-position layout are maintained HERE, before flights are built.
  { id: 'aircraft', label: 'Aircraft Profiling', icon: SlidersHorizontal, hint: 'Default load config per type & route · FFR / free-sale split' },
  { id: 'ops', label: 'Terminal Ops', icon: Warehouse, hint: 'FSU console, ULD breakdown, discrepancies, claims' },
  { id: 'ulds', label: 'ULD Fleet', icon: Boxes, hint: 'Containers & pallets' },
  // ULD Assignment: the classic build-up terminal screen — a ULD is loaded
  // with AWBs, weighed and planned onto an open flight (assigned/lying/free
  // queries kept verbatim from the legacy vocabulary).
  { id: 'uld-assignment', label: 'ULD Assignment', icon: Container, hint: 'Build-up, weigh & plan ULDs onto flights' },
  { id: 'billing', label: 'Billing', icon: ReceiptText, hint: 'CASS files, non-CASS invoices, ICH netting' },
  { id: 'compliance', label: 'PLACI / ACI', icon: ShieldCheck, hint: 'ICS2-EU · PACT-CA · PLACI-GB · PLACI-UAE' },
  // ONE Record is a BACKEND protocol setting (Admin → Protocol) · not a
  // main-menu module: the operator picks C-IMP vs ONE Record as config.
  { id: 'messaging', label: 'EDI & Messaging', icon: RadioTower, hint: 'C-IMP switchboard & outbox' },
  { id: 'reports', label: 'Reports', icon: BarChart3, hint: '26 reports · past / current / future · PDF, XLSX, CSV, TXT' },
  // Notifications: the shipper/consignee email outbox — every FSU status
  // event on an AWB with notification enabled queues a mail here.
  { id: 'notifications', label: 'Notifications', icon: Mail, hint: 'Shipper / consignee email outbox · resend & flush' },
  // Audit & History: TWO separate views — per-user screen history and
  // the compliance audit trail (user requirement: "audit trail alag say").
  { id: 'audit', label: 'Audit & History', icon: ScrollText, hint: 'Screen history per user + separate audit trail' },
  // User Accounts: the FULL Cargospot user form for airline-side staff
  // (Airline / GHA / GSA) · user info, employee info, contact, business
  // access, station & duty list boxes, password block.
  { id: 'user-accounts', label: 'User Account', icon: UserCog, hint: 'Airline / GHA / GSA staff · full staff user form' },
  // Agent Users: the SEPARATE page for agent portal logins (office-bound,
  // role forced server-side) — staff accounts never appear here.
  { id: 'agent-users', label: 'Agent Account', icon: UsersRound, hint: 'Agent portal logins · separate office-bound form' },
  // ---- Finance menu screens ----
  { id: 'cash-receiving', label: 'Cash Receiving', icon: Banknote, hint: 'Counter collections · CASH / CHEQUE / BANK / CARD / ONLINE' },
  { id: 'credit-limits', label: 'Credit Limits', icon: Gauge, hint: 'Exposure vs approved limit per account' },
  // CRA — Cargo Revenue Accounting: freight + other-carrier revenue minus
  // agent commission per AWB, rolled up per flight and per account.
  { id: 'cra', label: 'CRA', icon: Calculator, hint: 'Cargo Revenue Accounting · revenue, commission, net' },
  { id: 'admin', label: 'System Settings', icon: Settings, hint: 'Participants, RBAC, locks, embargoes, audit' },
] as const

/**
 * SIDEBAR MENU TREE (user spec): operational tools consolidated under ONE
 * Operations menu with Export / Import submenus, finance tools under
 * Finance, admin tools under Admin. A leaf id may appear under two menus
 * (Rates: pricing maintenance for ops + rate update for admin · General
 * Invoice: import desk + finance desk) — classic menu-tree behaviour.
 * `bookings` stays registered above for old #/bookings deep links but is
 * not part of the tree (Booking / Update Booking replaced it).
 * Expand/retract behaviour lives in the tested pure module src/lib/nav-tree.ts
 * (accordionNext · autoExtendNext — bun-tested in tests/unit/nav-tree.test.ts).
 */
const NAV_TREE: NavNode<LucideIcon>[] = [
  { type: 'item', id: 'dashboard' },
  { type: 'item', id: 'tracking' },
  {
    type: 'group', id: 'operations', label: 'Operations', icon: PlaneTakeoff,
    items: [],
    subgroups: [
      {
        id: 'export', label: 'Export', icon: PlaneTakeoff,
        items: [
          { id: 'booking' },
          { id: 'booking-update' },
          { id: 'awb' },
          { id: 'upu' },
          { id: 'rates' },
          { id: 'awb-verification' },
        ],
      },
      {
        id: 'import', label: 'Import', icon: PackageCheck,
        items: [
          { id: 'arrival' },
          { id: 'import-awb' },
          { id: 'flight-checkin' },
          { id: 'delivery' },
          { id: 'general-invoice' },
        ],
      },
      {
        id: 'flights-lc', label: 'Flights & Load Control', icon: Plane,
        items: [
          { id: 'flights' },
          { id: 'movement' },
          { id: 'acceptance' },
          { id: 'uld-assignment' },
          { id: 'ulds' },
          { id: 'aircraft' },
          { id: 'ops' },
        ],
      },
    ],
  },
  { type: 'item', id: 'reports' },
  {
    type: 'group', id: 'finance', label: 'Finance', icon: Wallet,
    items: [
      { id: 'cash-receiving' },
      { id: 'billing' },
      { id: 'general-invoice', label: 'Invoicing' },
      { id: 'credit-limits' },
      { id: 'cra' },
    ],
    subgroups: [],
  },
  {
    type: 'group', id: 'admin', label: 'Admin', icon: Settings,
    items: [
      { id: 'user-accounts' },
      { id: 'agent-users' },
      { id: 'notifications' },
      { id: 'rates', label: 'Rates Update' },
      { id: 'stock' },
      { id: 'messaging' },
      { id: 'compliance' },
      { id: 'audit' },
      { id: 'admin' },
    ],
    subgroups: [],
  },
]

type ModuleId = (typeof MODULES)[number]['id']

// ============================================================
// PORTAL SPLIT (user spec "agent k liay alag interface, airline staff ka
// alag"): the same codebase renders THREE distinct interface shells —
//  · ops   Airline Operations Console  (ADMIN/AIRLINE_STAFF/GHA/GSA/MGMT)
//  · agent Agent Portal                (AGENT · own-tenant forwarder)
//  · guest Public Tracking Portal      (GUEST)
// Each portal gets its own brand block, sidebar badge and landing screen;
// the visible AREA per role is additionally gated by RBAC (modulesForRole)
// and every API re-checks permissions server-side. The real login page is
// deferred — the demo user selector stands in until it ships.
// ============================================================
type PortalId = 'ops' | 'agent' | 'guest'

function portalForRole(role: DemoUser['role']): PortalId {
  if (role === 'AGENT') return 'agent'
  if (role === 'GUEST') return 'guest'
  return 'ops'
}

const PORTALS: Record<PortalId, { name: string; sub: string; badge: string; home: ModuleId; logoCls: string; badgeCls: string }> = {
  ops: {
    name: CARRIER.name,
    sub: 'Air Cargo Management System · OSS v2.0',
    badge: 'Airline Operations Console',
    home: 'dashboard',
    logoCls: 'bg-primary text-primary-foreground',
    badgeCls: 'text-sidebar-primary',
  },
  agent: {
    name: `${CARRIER.code} Agent Portal`,
    sub: 'Forwarder workspace · bookings, shipments & quotes',
    badge: 'Agent Portal',
    home: 'booking',
    logoCls: 'bg-violet-600 text-white',
    badgeCls: 'text-violet-600 dark:text-violet-400',
  },
  guest: {
    name: `${CARRIER.code} Tracking`,
    sub: 'Public shipment tracking portal',
    badge: 'Guest Access',
    home: 'tracking',
    logoCls: 'bg-emerald-600 text-white',
    badgeCls: 'text-emerald-600 dark:text-emerald-400',
  },
}

/** SECURITY FIX (QA-R1): modules the current role may open · RBAC-driven. */
function modulesForRole(role: DemoUser['role']) {
  return MODULES.filter((m) => can(role, MODULE_ACCESS[m.id] ?? 'user.manage'))
}

/** Instant hash-based view router · zero server round-trips, deep-linkable. */
function readHash(): ModuleId {
  const h = (typeof window !== 'undefined' ? window.location.hash.replace('#/', '').replace('#', '') : '') as ModuleId
  return MODULES.some((m) => m.id === h) ? h : 'dashboard'
}

// ============================================================
// SIDEBAR NAV · the grouped menu tree (Operations → Export/Import,
// Finance, Admin). Collapsible groups/subgroups persist per browser
// (localStorage 'skycargo-nav-groups'). RBAC is applied by the caller —
// it passes only the leaf ids the role may open; empty groups vanish.
// `showLabels=false` renders the md icon rail: one icon per UNIQUE leaf,
// in tree order, labels as tooltips.
// ============================================================
const NAV_DEFAULTS: Record<string, boolean> = { operations: true, finance: true, admin: true, export: true, import: true, 'flights-lc': false }

/** Normalized leaf metadata: readonly MODULES entries with label overrides applied. */
type ModuleMeta = { id: string; label: string; icon: LucideIcon; hint: string }

function SidebarNav(props: {
  visibleIds: ReadonlySet<string>
  active: string
  onSwitch: (id: string) => void
  openGroups: Record<string, boolean>
  toggleGroup: (id: string) => void
  showLabels: boolean
}) {
  const { visibleIds, active, onSwitch, openGroups, toggleGroup, showLabels } = props
  const labelCls = showLabels ? 'flex-1' : 'hidden flex-1 lg:inline'

  const metaOf = (leaf: NavLeaf): ModuleMeta | null => {
    const meta = MODULES.find((m) => m.id === leaf.id)
    if (!meta || !visibleIds.has(meta.id)) return null
    return { id: meta.id, label: leaf.label ?? meta.label, icon: meta.icon, hint: meta.hint }
  }

  const LeafButton = ({ meta, indent }: { meta: ModuleMeta; indent?: boolean }) => (
    <button
      onClick={() => onSwitch(meta.id)}
      onMouseEnter={() => prefetchModule(meta.id)}
      onFocus={() => prefetchModule(meta.id)}
      title={meta.label}
      className={`flex w-full items-center ${showLabels ? 'justify-start' : indent ? 'lg:justify-start' : 'justify-center lg:justify-start'} gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors ${
        active === meta.id ? 'bg-sidebar-primary/20 font-semibold text-sidebar-primary' : 'text-sidebar-foreground/80 hover:bg-sidebar-accent'
      }`}
    >
      <meta.icon className="h-4 w-4 shrink-0" />
      <span className={labelCls}>{meta.label}</span>
      {(meta.id === 'compliance' || meta.id === 'tracking') && (
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 ${showLabels ? '' : 'hidden lg:inline'}`} title="live data" />
      )}
    </button>
  )

  const uniqueRailLeaves: ModuleMeta[] = []
  if (!showLabels) {
    const seen = new Set<string>()
    for (const node of NAV_TREE) {
      const leaves = node.type === 'item' ? [node] : [...node.items, ...node.subgroups.flatMap((sg) => sg.items)]
      for (const leaf of leaves) {
        const meta = metaOf(leaf)
        if (meta && !seen.has(meta.id)) {
          seen.add(meta.id)
          uniqueRailLeaves.push(meta)
        }
      }
    }
  }

  if (showLabels) {
    return (
      <nav className="space-y-0.5">
        {NAV_TREE.map((node) => {
          if (node.type === 'item') {
            const meta = metaOf(node)
            if (!meta) return null
            return <LeafButton key={meta.id} meta={meta} />
          }
          const visibleItems = node.items.map(metaOf).filter((m): m is NonNullable<typeof m> => Boolean(m))
          const visibleSubgroups = node.subgroups
            .map((sg) => ({ ...sg, items: sg.items.map(metaOf).filter((m): m is NonNullable<typeof m> => Boolean(m)) }))
            .filter((sg) => sg.items.length > 0)
          if (visibleItems.length === 0 && visibleSubgroups.length === 0) return null
          const open = openGroups[node.id] ?? false
          const anyChildActive = [...visibleItems, ...visibleSubgroups.flatMap((sg) => sg.items)].some((m) => m.id === active)
          return (
            <div key={node.id} className="mt-0.5">
              <button
                onClick={() => toggleGroup(node.id)}
                title={node.label}
                className={`flex w-full items-center ${showLabels ? 'justify-start' : 'justify-center lg:justify-start'} gap-2.5 rounded-md px-2 py-2 text-left text-sm font-semibold transition-colors ${
                  open || anyChildActive ? 'text-sidebar-foreground' : 'text-sidebar-foreground/70 hover:bg-sidebar-accent'
                }`}
              >
                <node.icon className="h-4 w-4 shrink-0" />
                <span className={labelCls}>{node.label}</span>
                <ChevronDown className={`${showLabels ? 'inline' : 'hidden'} h-3.5 w-3.5 shrink-0 transition-transform lg:inline ${open ? '' : '-rotate-90'}`} />
              </button>
              {open && (
                <div className="ml-1 space-y-0.5 lg:ml-3 lg:border-l lg:border-sidebar-border lg:pl-1.5">
                  {visibleItems.map((meta) => <LeafButton key={meta.id} meta={meta} indent />)}
                  {visibleSubgroups.map((sg) => {
                    const subOpen = openGroups[sg.id] ?? false
                    const subActive = sg.items.some((m) => m.id === active)
                    return (
                      <div key={sg.id}>
                        <button
                          onClick={() => toggleGroup(sg.id)}
                          title={sg.label}
                          className={`flex w-full items-center ${showLabels ? 'justify-start' : 'justify-center lg:justify-start'} gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] font-semibold transition-colors ${
                            subOpen || subActive ? 'text-sidebar-foreground' : 'text-sidebar-foreground/60 hover:bg-sidebar-accent'
                          }`}
                        >
                          <sg.icon className="h-3.5 w-3.5 shrink-0 text-sidebar-foreground/60" />
                          {/* MOBILE FIX: these spans were hardcoded `hidden … lg:inline`, which left the
                              hamburger sheet (showLabels=true, < lg) with icon-only rows — labels now
                              follow showLabels so the sheet reads like the desktop menu. */}
                          <span className={showLabels ? 'flex-1' : 'hidden flex-1 lg:inline'}>{sg.label}</span>
                          <ChevronDown className={`${showLabels ? 'inline' : 'hidden'} h-3 w-3 shrink-0 transition-transform lg:inline ${subOpen ? '' : '-rotate-90'}`} />
                        </button>
                        {subOpen && (
                          <div className="ml-1 space-y-0.5 lg:ml-2.5 lg:border-l lg:border-sidebar-border/70 lg:pl-1.5">
                            {sg.items.map((meta) => (
                              <button
                                key={meta.id}
                                onClick={() => onSwitch(meta.id)}
                                onMouseEnter={() => prefetchModule(meta.id)}
                                onFocus={() => prefetchModule(meta.id)}
                                title={meta.label}
                                className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors ${
                                  active === meta.id ? 'bg-sidebar-primary/20 font-semibold text-sidebar-primary' : 'text-sidebar-foreground/75 hover:bg-sidebar-accent'
                                }`}
                              >
                                <meta.icon className="h-3.5 w-3.5 shrink-0" />
                                <span className={showLabels ? 'flex-1 truncate' : 'hidden flex-1 truncate lg:inline'}>{meta.label}</span>
                                <span className={`${showLabels ? 'hidden' : 'h-1.5 w-1.5 shrink-0 lg:hidden'} ${active === meta.id ? 'bg-sidebar-primary' : 'bg-transparent'}`} />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </nav>
    )
  }

  // icon rail (md · labels as tooltips, unique leaves in tree order)
  return (
    <nav className="space-y-0.5">
      {uniqueRailLeaves.map((meta) => <LeafButton key={meta.id} meta={meta} />)}
    </nav>
  )
}

export default function Home() {
  const [active, setActive] = useState<ModuleId>('dashboard')
  const [user, setUser] = useState<DemoUser>(DEMO_USERS[1])
  // REAL LOGIN GATE (user spec: login page + sirf apne rights wale areas):
  // false until a signed-in session hydrates · the shell never paints with
  // a demo identity anymore; no session -> /login.
  const [authed, setAuthed] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)
  const [mobileNav, setMobileNav] = useState(false)
  // sidebar group/subgroup collapse · defaults on the server (SSR-safe),
  // persisted browser choice merged in on hydration like the demo user
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(NAV_DEFAULTS)
  // center column owns the scroll in the app frame (header/footer/sidebar
  // are pinned) · ref lets a module switch reset its scroll position
  const mainRef = useRef<HTMLElement>(null)
  // Quick Links (Cargospot Menu-screen shortcuts): persisted per user in
  // the dashboard page prefs · the Customize menu on any screen edits them
  const { prefs: dashPrefs } = usePagePrefs('dashboard')

  const toggleGroup = useCallback((id: string) => {
    setOpenGroups((prev) => {
      // CLASSIC MENU (user spec "auto extend / retract"): opening a branch
      // retracts its siblings — one of Operations/Finance/Admin open at a
      // time, and within Operations one of Export/Import/Flights & LC.
      // (localStorage persistence lives in the dedicated effect below.)
      return accordionNext(prev, id, NAV_TREE)
    })
  }, [])

  // AUTO-EXTEND (user spec): whenever the active screen lives inside a
  // collapsed branch, open the whole parent chain so the highlighted item is
  // never hidden — covers clicks, #/hash deep-links and restored sessions.
  // React "adjust state during render" pattern (no setState-in-effect →
  // no cascading render): a no-op returns null and nothing re-renders.
  const extendedOpenGroups = autoExtendNext(openGroups, active, NAV_TREE)
  if (extendedOpenGroups) setOpenGroups(extendedOpenGroups)

  // persistence · every committed change lands in localStorage exactly once
  useEffect(() => {
    try { window.localStorage.setItem('skycargo-nav-groups', JSON.stringify(openGroups)) } catch { /* storage optional */ }
  }, [openGroups])

  useEffect(() => {
    // hydrate the SIGNED-IN SESSION + hash route + sidebar groups
    // asynchronously (avoids SSR hydration mismatch). PORTAL SPLIT: a
    // role's landing screen is its portal home (agent → booking, guest →
    // tracking) unless a deep link #/module was requested.
    const session = loadSession()
    queueMicrotask(() => {
      if (!session) {
        // no signed-in session -> the login page (first-run logins:
        // admin/admin · gha/gha · agent/agent · staff demo: demo123)
        window.location.href = '/login'
        return
      }
      setUser(session.user)
      setAuthed(true)
      const h = readHash()
      const portalHome = PORTALS[portalForRole(session.user.role)].home
      setActive(h === 'dashboard' && portalHome !== 'dashboard' ? portalHome : h)
      try {
        const saved = window.localStorage.getItem('skycargo-nav-groups')
        if (saved) setOpenGroups((prev) => ({ ...prev, ...(JSON.parse(saved) as Record<string, boolean>) }))
      } catch { /* storage optional */ }
    })
    const onHash = () => setActive(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const switchTo = useCallback((id: ModuleId) => {
    setActive(id)
    setMobileNav(false)
    if (typeof window !== 'undefined' && window.location.hash !== `#/${id}`) {
      window.history.replaceState(null, '', `#/${id}`)
    }
    // reset the SCROLL CONTAINER (center column), not the window — the app
    // frame pins header/footer/sidebar and only the center scrolls
    mainRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [])

  // sign-out · clears the session token, back to the sign-in page
  const signOut = useCallback(() => {
    clearSession()
    window.location.href = '/login'
  }, [])

  const changed = () => setRefreshToken((t) => t + 1)

  // ---- GLOBAL DATA-SYNC BUS (v3) ---- any successful write anywhere (this
  // tab, another module or another browser tab) invalidates the SW API cache
  // and bumps refreshToken here, so every mounted module refetches from the
  // network — "ek jagah kaam hota hai to dusri jagah reflect nahi hota" fixed.
  // The bus debounces bursts (write + onChanged + SW echo collapse into one).
  useEffect(() => {
    initSyncBus()
    return onDataInvalidated(() => setRefreshToken((t) => t + 1))
  }, [])

  // ---- USER SCREEN HISTORY ("jo user jis screen per kam kry us ki history")
  // every module switch posts ENTER; the cleanup posts LEAVE with the
  // measured duration — the Audit & History screen aggregates these.
  const visitIdRef = useRef<string | null>(null)
  useEffect(() => {
    let disposed = false
    api<{ visitId: string }>('/api/history', {
      method: 'POST',
      body: { action: 'enter', pageKey: active, pageTitle: MODULES.find((m) => m.id === active)?.label ?? active },
      user,
    })
      .then((r) => { if (!disposed) visitIdRef.current = r.visitId })
      .catch(() => { /* history must never break navigation */ })
    return () => {
      disposed = true
      const vid = visitIdRef.current
      visitIdRef.current = null
      if (vid) {
        void api('/api/history', { method: 'POST', body: { action: 'leave', visitId: vid }, user }).catch(() => {})
      }
    }
  }, [active, user])

  const visibleModules = useMemo(() => modulesForRole(user.role), [user.role])
  const activeAllowed = visibleModules.some((m) => m.id === active)
  const activeMeta = MODULES.find((m) => m.id === active)
  const portal = PORTALS[portalForRole(user.role)]
  const quickLinkModules = useMemo(() => dashPrefs.quickLinks
    .map((id) => MODULES.find((m) => m.id === id))
    .filter((m): m is (typeof MODULES)[number] => Boolean(m) && visibleModules.some((v) => v.id === m?.id)), [dashPrefs.quickLinks, visibleModules])

  // the RBAC'd leaf-id set the grouped tree renders from
  const visibleIds = useMemo(() => new Set(visibleModules.map((m) => m.id as string)), [visibleModules])
  const navProps = { visibleIds, active, onSwitch: (id: string) => switchTo(id as ModuleId), openGroups, toggleGroup } as const

  // session gate render · hooks above stay mounted (rules of hooks), the
  // shell only paints for a signed-in identity
  if (!authed) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-4 text-center">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Checking your session…</p>
        <p className="text-xs text-muted-foreground/70">Not signed in? Redirecting to the sign-in page.</p>
      </main>
    )
  }

  return (
    // APP FRAME (user spec): header glued to the top bezel, footer glued to
    // the bottom bezel, sidebar glued to the left bezel — only the center
    // column scrolls, so every screen size keeps the full nav/footer visible
    // and the freed space goes to the content (fluid scale in globals.css).
    <div className="app-frame flex flex-col overflow-hidden bg-background">
      {/* header · full-width solid surface pinned to the top edge */}
      <header className="z-40 shrink-0 border-b bg-card shadow-sm">
        <div className="flex items-center gap-3 px-3 py-2 md:px-4 md:py-2.5">
          <div className="md:hidden">
            <Sheet open={mobileNav} onOpenChange={setMobileNav}>
              <SheetTrigger asChild><Button variant="outline" size="icon"><Menu className="h-4 w-4" /></Button></SheetTrigger>
              <SheetContent side="left" className="w-64 overflow-y-auto bg-sidebar p-3 text-sidebar-foreground">
                <SheetTitle className="flex items-center gap-2 text-sm text-sidebar-foreground">
                  <PlaneTakeoff className={`h-4 w-4 ${portal.badgeCls}`} /> {portal.badge}
                </SheetTitle>
                <SidebarNav {...navProps} showLabels />
                {user.role === 'GUEST' && (
                  <p className="mt-3 rounded-md bg-sidebar-accent p-2.5 text-[10.5px] leading-relaxed text-sidebar-foreground/70">
                    Guest sign-in · only public tracking is available. Admin assigns roles in the Admin module.
                  </p>
                )}
              </SheetContent>
            </Sheet>
          </div>
          <button className="flex items-center gap-2" onClick={() => switchTo(portal.home)} title="Portal home">
            <div className={`flex h-8 w-8 items-center justify-center rounded-md ${portal.logoCls}`}><PlaneTakeoff className="h-4.5 w-4.5" /></div>
            <div className="text-left leading-tight">
              <h1 className="text-sm font-bold tracking-tight">{portal.name}</h1>
              <p className="hidden text-[10px] text-muted-foreground sm:block">{portal.sub}</p>
            </div>
          </button>
          <div className="ml-auto flex items-center gap-2">
            {/* user spec: top-right connectivity light · green = good,
                amber = slow, red = no internet (tooltip has the detail) */}
            <InternetStatus />
            {/* user spec: 3 time-display modes — base station / local
                station / UTC · one switch, every screen re-renders */}
            <TimeModeSelect />
            {/* user spec: user khud apni theme change kar sake · light /
                dark / system + accent themes, persisted per browser */}
            <ThemeToggle />
            {/* signed-in identity (real session · token-signed) + self-service
                password rotation + sign-out. Role decides the visible areas —
                server-side RBAC re-checks every API call. */}
            <span className="hidden max-w-52 truncate text-[11px] font-medium text-muted-foreground sm:block" title={`${user.name} · ${user.role} · ${user.station}`}>
              {user.name} · {user.role}
            </span>
            <span className="hidden items-center gap-1 rounded-md bg-secondary px-2 py-1 text-[11px] font-semibold text-secondary-foreground md:flex" title="Your working station · shown on edit locks">
              <MapPin className="h-3 w-3" /> {user.station}
            </span>
            <ChangePasswordDialog username={user.username} />
            <Button variant="outline" size="sm" className="h-8 gap-1.5 px-2.5 text-xs" onClick={signOut} title="End session and return to the sign-in page">
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>

      {/* body · sidebar column + scrolling center, fills the frame height */}
      <div className="flex min-h-0 w-full flex-1">
        {/* desktop sidebar · glued to the LEFT BEZEL, full column height.
            md = icon rail (labels as tooltips) · lg+ = the grouped menu tree
            (Operations → Export/Import/Flights & LC · Finance · Admin) with
            collapsible groups persisted per browser. */}
        <aside className="hidden w-12 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground md:flex lg:w-56 2xl:w-64">
          <div className="flex-1 overflow-y-auto scroll-thin px-1.5 py-3 lg:px-2.5">
            {/* PORTAL BADGE · which interface the signed-in role is using */}
            <p className={`mb-2 hidden truncate px-2 text-[10px] font-bold uppercase tracking-wider lg:block ${portal.badgeCls}`} title={portal.badge}>
              {portal.badge}
            </p>
            {/* Quick Links · Cargospot Menu-screen shortcuts, user-pinned via
                the Customize menu · rendered only when the user pinned some */}
            {quickLinkModules.length > 0 && (
              <>
                <p className="mb-2 hidden px-2 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/50 lg:block">Quick links</p>
                <div className="mb-3 space-y-0.5">
                  {quickLinkModules.map((m) => (
                    <button key={`ql-${m.id}`} onClick={() => switchTo(m.id)} title={`Quick link · ${m.label}`}
                      className={`flex w-full items-center justify-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors lg:justify-start ${
                        active === m.id ? 'bg-sidebar-primary/20 font-semibold text-sidebar-primary' : 'text-amber-600 hover:bg-sidebar-accent dark:text-amber-400'
                      }`}>
                      <Star className="h-3.5 w-3.5 shrink-0 fill-current" />
                      <span className="hidden flex-1 truncate lg:inline">{m.label}</span>
                    </button>
                  ))}
                </div>
                <div className="mx-2 mb-2 hidden border-t border-sidebar-border lg:block" />
              </>
            )}
            {/* md · compact icon rail: unique leaves in menu-tree order */}
            <div className="lg:hidden">
              <SidebarNav {...navProps} showLabels={false} />
            </div>
            <p className="mb-2 hidden px-2 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/50 lg:block">Menus</p>
            {/* lg+ · grouped menu tree with collapsible groups */}
            <div className="hidden lg:block">
              <SidebarNav {...navProps} showLabels />
            </div>
            {user.role === 'GUEST' && (
              <p className="mt-3 hidden rounded-md bg-sidebar-accent p-2.5 text-[10.5px] leading-relaxed text-sidebar-foreground/70 lg:block">
                Guest sign-in · only public tracking is available.
              </p>
            )}
          </div>
        </aside>

        {/* content · the ONLY scrolling region (flex-1 min-h-0) · width tiers
            let each resolution use the freed space: HD 1400 · FHD 1600 ·
            QHD 1800 · 2K 2200 · 4K/8K 3200 (readable tables, no 8-km lines) */}
        <main ref={mainRef} className="min-w-0 flex-1 overflow-y-auto scroll-thin">
          <div className="mx-auto w-full max-w-[1400px] px-4 py-4 xl:max-w-[1600px] md:px-6 2xl:max-w-[1800px] md:py-5 2xl:px-10 2xl:py-6 min-[2560px]:max-w-[2200px] min-[3840px]:max-w-[3200px]">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold tracking-tight">{activeMeta?.label}</h2>
                <p className="text-xs text-muted-foreground">{activeMeta?.hint}</p>
              </div>
              <div className="flex items-center gap-2">
                {/* EVERY page gets the Customize option (Cargospot default
                    values / default queries / delete-confirm / quick links) */}
                <CustomizeMenu pageKey={active} label={activeMeta?.label} />
                <HelpButton topicId={active} />
              </div>
            </div>
            {/* presence strip · who is on this screen, who is editing what,
                and the recent-update feed (1000-user awareness requirement) */}
            <PagePresenceBar pageKey={active} user={user} />
            {!activeAllowed ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-card p-12 text-center">
                <ShieldAlert className="h-10 w-10 text-destructive" />
                <h3 className="text-base font-semibold">Access denied · role {user.role}</h3>
                <p className="max-w-md text-sm text-muted-foreground">
                  Your role does not carry the permission for this module. User rights are managed by the system administrator (Admin → Users).
                </p>
              </div>
            ) : (
              <>
                <div className={activeMeta?.id && dashPrefs.density === 'compact' ? 'text-[13px]' : dashPrefs.density === 'comfortable' ? 'text-[15px]' : undefined}>
                {active === 'dashboard' && <Dashboard user={user} refreshToken={refreshToken} />}
                {active === 'tracking' && <LiveTracking refreshToken={refreshToken} />}
                {active === 'bookings' && <Bookings user={user} refreshToken={refreshToken} onChanged={changed} />}
                {active === 'awb' && <AwbModule user={user} refreshToken={refreshToken} onChanged={changed} />}
                {active === 'acceptance' && <ExportAcceptance user={user} refreshToken={refreshToken} onChanged={changed} />}
                {active === 'stock' && <StockModule user={user} refreshToken={refreshToken} />}
                {active === 'flights' && <Flights user={user} refreshToken={refreshToken} onChanged={changed} />}
                {active === 'movement' && <MovementControl refreshToken={refreshToken} />}
                {active === 'aircraft' && <AircraftProfiles user={user} refreshToken={refreshToken} />}
                {active === 'ops' && <TerminalOps user={user} refreshToken={refreshToken} onChanged={changed} />}
                {active === 'ulds' && <Ulds user={user} refreshToken={refreshToken} />}
                {active === 'uld-assignment' && <UldAssignment user={user} refreshToken={refreshToken} />}
                {active === 'rates' && <Rates user={user} refreshToken={refreshToken} />}
                {active === 'billing' && <BillingModule refreshToken={refreshToken} />}
                {active === 'compliance' && <ComplianceModule refreshToken={refreshToken} />}
                {active === 'messaging' && <Messaging user={user} refreshToken={refreshToken} />}
                {active === 'reports' && <ReportsModule refreshToken={refreshToken} />}
                {active === 'notifications' && <Notifications user={user} refreshToken={refreshToken} />}
                {active === 'upu' && <UpuMail user={user} refreshToken={refreshToken} />}
                {active === 'audit' && <AuditHistory user={user} refreshToken={refreshToken} />}
                {active === 'user-accounts' && <StaffUsers user={user} refreshToken={refreshToken} />}
                {active === 'agent-users' && <AgentUsers user={user} refreshToken={refreshToken} />}
                {active === 'admin' && <Admin user={user} refreshToken={refreshToken} onChanged={changed} />}
                {/* ---- Operations menu split (Export / Import) ---- */}
                {active === 'booking' && <Bookings user={user} refreshToken={refreshToken} onChanged={changed} initialView="create" />}
                {active === 'booking-update' && <Bookings user={user} refreshToken={refreshToken} onChanged={changed} />}
                {active === 'awb-verification' && <AwbVerification refreshToken={refreshToken} />}
                {active === 'arrival' && <ArrivalModule user={user} refreshToken={refreshToken} />}
                {active === 'import-awb' && <ImportAwbModule user={user} refreshToken={refreshToken} />}
                {active === 'flight-checkin' && <FlightCheckinModule user={user} refreshToken={refreshToken} />}
                {active === 'delivery' && <TerminalOps user={user} refreshToken={refreshToken} onChanged={changed} initialTab="delivery" />}
                {active === 'general-invoice' && <GeneralInvoice refreshToken={refreshToken} />}
                {/* ---- Finance menu ---- */}
                {active === 'cash-receiving' && <CashReceivingModule user={user} refreshToken={refreshToken} />}
                {active === 'credit-limits' && <CreditLimitsModule user={user} refreshToken={refreshToken} />}
                {active === 'cra' && <CraModule refreshToken={refreshToken} />}
                </div>
              </>
            )}
          </div>
        </main>
      </div>

      {/* footer · full-width solid surface pinned to the bottom edge */}
      <footer className="shrink-0 border-t bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[11px] text-muted-foreground md:px-6 md:py-2.5 2xl:px-10">
          <p>© {new Date().getFullYear()} {CARRIER.name}: open-source cargo management for low-cost &amp; small-scale airlines. Fictional demo data.</p>
          <p className="flex flex-wrap items-center gap-x-1 font-mono">
            <span>API:</span><a href="/api" className="underline hover:text-foreground">/api</a>
            <span>· docs: docs/openapi.yaml</span>
            <span>·</span><a href="/terms" className="underline hover:text-foreground">Terms</a>
            <span>·</span><a href="/privacy" className="underline hover:text-foreground">Privacy</a>
          </p>
        </div>
      </footer>
    </div>
  )
}
