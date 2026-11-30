'use client'

/**
 * BookingForm — the reservation form in both modes:
 *   · create  → "Create Booking" (empty, CargoSpot create screen)
 *   · edit    → "Current Booking" (loaded from an existing booking; the page
 *               where already-booked shipments are amended before Full AWB
 *               issuance and FOH acceptance)
 *
 * Modelled on the classic CargoSpot screens: AWB/SRN/PLACI header · cargo row
 * · flight routing table (+ Pieces/Weight/Volume/Status/Rcv columns in edit
 * mode) with the Group/Weight/Volume/ULD split panel · shipper/consignee ·
 * SHC/product/handling/OSI · remarks · action bar — rebuilt on the ACMS
 * design system. Every field maps to a real Booking column.
 *
 * Buttons that belong to other modules (FFA Query, History, Prints…) render
 * disabled with a tooltip pointing at the owning module — no fake UI.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Progress } from '@/components/ui/progress'
import { useToast } from '@/hooks/use-toast'
import { ArrowLeft, Calculator, Plus, RotateCcw, Save, Trash2, TrendingUp } from 'lucide-react'
import { TagBadge } from './shared'
import { fmtDate, fmtMoney, api, type DemoUser } from './client-api'
import { HelpField, FIELD_RULES } from './field-help'
import { volumetricFromDims, type DimUnit } from '@/lib/cargo/dims'

interface Participant { id: string; code: string; name: string; type: string; cassAgent?: boolean }
interface FlightLite {
  id: string
  flightNo: string
  origin: string
  destination: string
  std: string
  status: string
  maxPayloadKg: number
  maxVolumeM3?: number
  bookedWeightKg?: number
  bookedVolumeM3?: number
  loadFactorPct?: number
}
interface Allotment {
  id: string
  participantId: string
  flightNo: string
  origin: string
  destination: string
  validFrom: string
  validTo: string
  weightKg: number
  volumeM3: number
  usedWeightKg: number
  status: string
}
interface Quote {
  chargeableWeightKg: number
  volumetricWeightKg: number
  weightBasis: string
  appliedRateType: string
  appliedWeightBreak: number | null
  ratePerKg: number | null
  weightCharge: number
  valuationCharge: number
  otherChargesDueAgent: number
  totalCharge: number
  currency: string
  ratingUpApplied: boolean
  contractApplied: boolean
  trace: string[]
}
interface CargoPart { group: string; weightKg: string; volumeM3: string; uld: string }
interface DimLine { l: string; w: string; h: string; qty: string }
const EMPTY_DIM: DimLine = { l: '', w: '', h: '', qty: '1' }

/** Full booking row as returned by GET /api/bookings/[id] (Prisma JSON). */
export interface BookingDetail {
  id: string
  reference: string
  status: string
  createdAt: string
  participantId: string
  origin: string
  destination: string
  flightId: string | null
  pieces: number
  grossWeightKg: number
  volumeM3: number
  commodityCode: string
  commodityDescription: string
  specialHandlingCodes: string
  isAllotment: boolean
  paymentTerms: string
  requestedAwbNumber: string | null
  srn: string | null
  externalRef: string | null
  placiStatus: string | null
  customsStatus: string | null
  shipmentType: string
  slac: string | null
  priority: string
  chargeWeightOverrideKg: number | null
  dimUnit: string
  dimensions: string | null
  shipperName: string
  consigneeName: string
  product: string | null
  priceClass: string
  handlingNotes: string
  osi: string
  iataNote: string
  remarks: string
  eAwb: boolean
  cargoParts: string | null
  dgrDetails: string | null
  awb: { number: string; status: string } | null
  flight: { id: string; flightNo: string; origin: string; destination: string; std: string } | null
}

const EMPTY_FORM = {
  requestedAwbNumber: '',
  srn: '',
  externalRef: '',
  origin: 'LHE',
  destination: 'DXB',
  placiStatus: '',
  customsStatus: '',
  participantId: '',
  paymentTerms: 'PREPAID',
  shipmentType: 'DIRECT',
  isMaster: false,
  pieces: '1',
  grossWeightKg: '',
  volumeM3: '',
  chargeWeightOverrideKg: '',
  slac: '',
  unNumber: '',
  commodityCode: 'GEN',
  commodityDescription: '',
  priority: 'NORMAL',
  flightId: '',
  isAllotment: false,
  shipperName: '',
  consigneeName: '',
  shcCustom: '',
  product: '',
  priceClass: 'STANDARD',
  handlingNotes: '',
  osi: '',
  iataNote: '',
  remarks: '',
  eAwb: true,
}

type FormState = typeof EMPTY_FORM

/** Common IATA SSR / special handling codes offered as one-click chips. */
const SHC_CHIPS = ['PER', 'VAL', 'HEA', 'DGR', 'AVI', 'EAT', 'PHP', 'NFA', 'URG', 'BIG', 'HUM', 'BUP']

const EMPTY_PART: CargoPart = { group: '', weightKg: '', volumeM3: '', uld: '' }

/** Load an existing booking into the form state (edit / Current Booking mode). */
function bookingToForm(b: BookingDetail): { form: FormState; chips: string[]; parts: CargoPart[]; dims: DimLine[]; unit: DimUnit } {
  const codes = (b.specialHandlingCodes ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const chips = codes.filter((c) => SHC_CHIPS.includes(c))
  const custom = codes.filter((c) => !SHC_CHIPS.includes(c)).join(', ')
  let unNumber = ''
  try {
    if (b.dgrDetails) unNumber = (JSON.parse(b.dgrDetails) as { unNumber?: string }).unNumber ?? ''
  } catch { /* corrupt JSON tolerated · field stays empty */ }
  const storedParts = (() => {
    try {
      const arr = b.cargoParts ? (JSON.parse(b.cargoParts) as { group?: string; weightKg?: number; volumeM3?: number; uld?: string }[]) : []
      if (arr.length === 0) return [{ ...EMPTY_PART }]
      return arr.map((p) => ({
        group: p.group ?? '',
        weightKg: p.weightKg != null ? String(p.weightKg) : '',
        volumeM3: p.volumeM3 != null ? String(p.volumeM3) : '',
        uld: p.uld ?? '',
      }))
    } catch {
      return [{ ...EMPTY_PART }]
    }
  })()
  const storedDims: DimLine[] = (() => {
    try {
      const arr = b.dimensions ? (JSON.parse(b.dimensions) as { l?: number; w?: number; h?: number; qty?: number }[]) : []
      if (arr.length === 0) return [{ ...EMPTY_DIM }]
      return arr.map((d) => ({
        l: d.l != null ? String(d.l) : '',
        w: d.w != null ? String(d.w) : '',
        h: d.h != null ? String(d.h) : '',
        qty: d.qty != null ? String(d.qty) : '1',
      }))
    } catch {
      return [{ ...EMPTY_DIM }]
    }
  })()
  return {
    dims: storedDims,
    unit: (b.dimUnit === 'IN' ? 'IN' : 'CM') as DimUnit,
    form: {
      ...EMPTY_FORM,
      requestedAwbNumber: b.requestedAwbNumber ?? '',
      srn: b.srn ?? '',
      externalRef: b.externalRef ?? '',
      origin: b.origin,
      destination: b.destination,
      placiStatus: b.placiStatus ?? '',
      customsStatus: b.customsStatus ?? '',
      participantId: b.participantId,
      paymentTerms: b.paymentTerms,
      // MASTER is driven by the "Is Master" checkbox, not the select
      shipmentType: b.shipmentType === 'MASTER' ? 'DIRECT' : b.shipmentType,
      isMaster: b.shipmentType === 'MASTER',
      pieces: String(b.pieces),
      grossWeightKg: String(b.grossWeightKg),
      volumeM3: String(b.volumeM3),
      chargeWeightOverrideKg: b.chargeWeightOverrideKg != null ? String(b.chargeWeightOverrideKg) : '',
      slac: b.slac ?? '',
      unNumber,
      commodityCode: b.commodityCode,
      commodityDescription: b.commodityDescription,
      priority: b.priority,
      flightId: b.flightId ?? '',
      isAllotment: b.isAllotment,
      shipperName: b.shipperName,
      consigneeName: b.consigneeName,
      shcCustom: custom,
      product: b.product ?? '',
      priceClass: b.priceClass,
      handlingNotes: b.handlingNotes,
      osi: b.osi,
      iataNote: b.iataNote,
      remarks: b.remarks,
      eAwb: b.eAwb,
    },
    chips,
    parts: storedParts,
  }
}

export function BookingForm({ user, booking, onBack, onSaved }: {
  user: DemoUser
  /** present → edit mode ("Current Booking") · absent → create mode */
  booking?: BookingDetail
  onBack: () => void
  onSaved: () => void
}) {
  const isEdit = !!booking
  const { toast } = useToast()
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [shcChips, setShcChips] = useState<string[]>([])
  const [parts, setParts] = useState<CargoPart[]>([{ ...EMPTY_PART }])
  const [dimUnit, setDimUnit] = useState<DimUnit>('CM')
  const [dims, setDims] = useState<DimLine[]>([{ ...EMPTY_DIM }])
  const [participants, setParticipants] = useState<Participant[]>([])
  const [flights, setFlights] = useState<FlightLite[]>([])
  const [allotments, setAllotments] = useState<Allotment[]>([])
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [showQuote, setShowQuote] = useState(true)
  const [saving, setSaving] = useState(false)

  const quoteRef = useRef<HTMLDivElement>(null)
  const osiRef = useRef<HTMLTextAreaElement>(null)
  const partsRef = useRef<HTMLDivElement>(null)
  const routingRef = useRef<HTMLDivElement>(null)
  const dimRef = useRef<HTMLDivElement>(null)

  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }))

  const load = useCallback(async () => {
    try {
      const [p, f, a] = await Promise.all([
        api<{ participants: Participant[] }>('/api/participants'),
        api<{ flights: FlightLite[] }>('/api/flights'),
        api<{ allotments: Allotment[] }>('/api/allotments'),
      ])
      setParticipants(p.participants.filter((x) => x.type === 'AGENT' || x.type === 'GHA'))
      setFlights(f.flights.filter((x) => ['SCHEDULED', 'BOARDING'].includes(x.status)))
      setAllotments(a.allotments.filter((x) => x.status === 'ACTIVE'))
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [toast])

  useEffect(() => { load() }, [load])

  // edit mode: hydrate the whole form from the booking row
  useEffect(() => {
    if (booking) {
      const pre = bookingToForm(booking)
      setForm(pre.form)
      setShcChips(pre.chips)
      setParts(pre.parts)
      setDims(pre.dims)
      setDimUnit(pre.unit)
    }
  }, [booking])

  // ---- live quote (same engine the API prices the booking with) ----
  useEffect(() => {
    const w = Number(form.grossWeightKg)
    if (!form.origin || !form.destination || !w || w <= 0) { setQuote(null); return }
    setQuoteLoading(true)
    const t = setTimeout(() => {
      api<{ quote: Quote }>('/api/rates/quote', {
        method: 'POST',
        body: {
          origin: form.origin,
          destination: form.destination,
          commodityCode: form.commodityCode,
          pieces: Number(form.pieces) || 1,
          grossWeightKg: w,
          volumeM3: Number(form.volumeM3) || 0,
          participantId: form.participantId || null,
        },
        user,
      })
        .then((r) => setQuote(r.quote))
        .catch(() => setQuote(null))
        .finally(() => setQuoteLoading(false))
    }, 350)
    return () => clearTimeout(t)
  }, [form.origin, form.destination, form.commodityCode, form.grossWeightKg, form.volumeM3, form.pieces, form.participantId, user])

  const selectedFlight = flights.find((f) => f.id === form.flightId)
  // edit mode: the assigned flight may no longer be "SCHEDULED/BOARDING" in
  // the dropdown source (e.g. status moved on) — keep it visible anyway
  const flightOptions = useMemo(() => {
    if (isEdit && booking?.flight && !flights.some((f) => f.id === booking.flight!.id)) {
      return [
        {
          id: booking.flight.id,
          flightNo: booking.flight.flightNo,
          origin: booking.flight.origin,
          destination: booking.flight.destination,
          std: booking.flight.std,
          status: 'ASSIGNED',
          maxPayloadKg: 0,
        },
        ...flights,
      ]
    }
    return flights
  }, [isEdit, booking, flights])
  const flightNow = flightOptions.find((f) => f.id === form.flightId)

  // density = gross / volume · the number DIM surveys are checked against
  const density = useMemo(() => {
    const w = Number(form.grossWeightKg)
    const v = Number(form.volumeM3)
    if (w > 0 && v > 0) return (w / v).toFixed(2)
    return null
  }, [form.grossWeightKg, form.volumeM3])

  // manual charge-weight estimate: weight charge scales linearly with the
  // applied per-kg rate; valuation/other charges stay flat
  const overrideEstimate = useMemo(() => {
    const ov = Number(form.chargeWeightOverrideKg)
    if (!quote || !quote.ratePerKg || !ov || ov <= 0) return null
    const estWeightCharge = quote.ratePerKg * ov
    return { kg: ov, total: estWeightCharge + (quote.totalCharge - quote.weightCharge) }
  }, [quote, form.chargeWeightOverrideKg])

  const specialHandlingCodes = useMemo(() => {
    const custom = form.shcCustom.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
    return Array.from(new Set([...shcChips, ...custom])).join(', ')
  }, [shcChips, form.shcCustom])

  const matchingAllotment = useMemo(() => {
    if (!form.participantId || !flightNow) return null
    return allotments.find((a) =>
      a.participantId === form.participantId &&
      (a.flightNo === flightNow.flightNo || (a.origin === form.origin && a.destination === form.destination)),
    ) ?? null
  }, [allotments, form.participantId, form.origin, form.destination, flightNow])

  const payloadPct = flightNow && flightNow.maxPayloadKg > 0
    ? Math.min(100, Math.round(((flightNow.bookedWeightKg ?? 0) / flightNow.maxPayloadKg) * 100))
    : null

  const shcValid = specialHandlingCodes === '' || FIELD_RULES.shc(specialHandlingCodes).ok
  const awbValid = form.requestedAwbNumber.trim() === '' || FIELD_RULES.awbFull(form.requestedAwbNumber.trim()).ok
  const unValid = form.unNumber.trim() === '' || FIELD_RULES.unNumber(form.unNumber.trim()).ok
  const overrideValid = form.chargeWeightOverrideKg.trim() === '' || FIELD_RULES.weight(form.chargeWeightOverrideKg.trim()).ok
  const partsValid = parts.every((p) =>
    (p.weightKg.trim() === '' || FIELD_RULES.weight(p.weightKg.trim()).ok) &&
    (p.volumeM3.trim() === '' || FIELD_RULES.volume(p.volumeM3.trim()).ok) &&
    (p.uld.trim() === '' || FIELD_RULES.uldTag(p.uld.trim().toUpperCase()).ok),
  )
  const originDestMismatch = isEdit && !!flightNow && !!booking?.flight &&
    (form.origin !== booking.flight.origin || form.destination !== booking.flight.destination)

  const canSubmit =
    form.participantId !== '' &&
    FIELD_RULES.airport(form.origin).ok &&
    FIELD_RULES.airport(form.destination).ok &&
    FIELD_RULES.pieces(form.pieces).ok &&
    FIELD_RULES.weight(form.grossWeightKg).ok &&
    awbValid && shcValid && unValid && overrideValid && partsValid &&
    !originDestMismatch &&
    !saving

  const resetForm = () => {
    if (booking) {
      const pre = bookingToForm(booking)
      setForm(pre.form)
      setShcChips(pre.chips)
      setParts(pre.parts)
      setDims(pre.dims)
      setDimUnit(pre.unit)
    } else {
      setForm({ ...EMPTY_FORM })
      setShcChips([])
      setParts([{ ...EMPTY_PART }])
      setDims([{ ...EMPTY_DIM }])
      setDimUnit('CM')
      setQuote(null)
    }
  }

  const toggleChip = (code: string) =>
    setShcChips((c) => (c.includes(code) ? c.filter((x) => x !== code) : [...c, code]))

  const setPart = (i: number, patch: Partial<CargoPart>) =>
    setParts((ps) => ps.map((p, idx) => (idx === i ? { ...p, ...patch } : p)))

  const setDimLine = (i: number, patch: Partial<DimLine>) =>
    setDims((ds) => ds.map((d, idx) => (idx === i ? { ...d, ...patch } : d)))

  /** validated dim lines (only rows with all three sides filled) */
  const validDims = useMemo(
    () =>
      dims
        .filter((d) => d.l.trim() !== '' && d.w.trim() !== '' && d.h.trim() !== '')
        .map((d) => ({ l: Number(d.l), w: Number(d.w), h: Number(d.h), qty: Math.max(1, Number(d.qty) || 1) })),
    [dims],
  )
  const dimPreview = useMemo(() => {
    if (validDims.length === 0) return null
    return volumetricFromDims(validDims, dimUnit)
  }, [validDims, dimUnit])

  /** DIM → volume + volumetric weight apply: fills Volume (m³) and the charge-weight override suggestion */
  const applyDims = () => {
    if (!dimPreview) return
    set({ volumeM3: dimPreview.volumeM3.toFixed(3) })
    toast({
      title: 'Dimensions applied',
      description: `Volume ${dimPreview.volumeM3.toFixed(3)} m³ · volumetric ${dimPreview.volumetricKg} kg (${dimPreview.divisorLabel})${dimPreview.volumetricLb ? ` · ${dimPreview.volumetricLb} lb` : ''}`,
    })
  }

  const saveBooking = async () => {
    setSaving(true)
    try {
      const un = form.unNumber.trim()
      const isDgr = un !== '' || shcChips.includes('DGR') || form.commodityCode === 'DGR'
      const validParts = parts
        .filter((p) => p.group.trim() !== '' || p.weightKg.trim() !== '' || p.volumeM3.trim() !== '' || p.uld.trim() !== '')
        .map((p) => ({
          group: p.group.trim(),
          pieces: 0,
          weightKg: Number(p.weightKg) || 0,
          volumeM3: Number(p.volumeM3) || 0,
          uld: p.uld.trim().toUpperCase(),
        }))

      const body = {
        participantId: form.participantId,
        flightId: form.flightId || null,
        origin: form.origin.toUpperCase(),
        destination: form.destination.toUpperCase(),
        pieces: Number(form.pieces),
        grossWeightKg: Number(form.grossWeightKg),
        volumeM3: Number(form.volumeM3) || 0,
        dimUnit,
        dimensions: validDims.length > 0 ? validDims : undefined,
        commodityCode: form.commodityCode,
        commodityDescription: form.commodityDescription,
        specialHandlingCodes,
        paymentTerms: form.paymentTerms,
        isAllotment: form.isAllotment,
        isDgr,
        dgrDetails: un ? { unNumber: un } : undefined,
        requestedAwbNumber: form.requestedAwbNumber.trim() || undefined,
        srn: form.srn.trim() || undefined,
        externalRef: form.externalRef.trim() || undefined,
        placiStatus: form.placiStatus || undefined,
        customsStatus: form.customsStatus || undefined,
        shipmentType: form.isMaster ? 'MASTER' : form.shipmentType,
        slac: form.slac.trim() || undefined,
        priority: form.priority,
        chargeWeightOverrideKg: form.chargeWeightOverrideKg.trim() ? Number(form.chargeWeightOverrideKg) : undefined,
        shipperName: form.shipperName.trim(),
        consigneeName: form.consigneeName.trim(),
        product: form.product.trim() || undefined,
        priceClass: form.priceClass,
        handlingNotes: form.handlingNotes,
        osi: form.osi,
        iataNote: form.iataNote,
        remarks: form.remarks,
        eAwb: form.eAwb,
        cargoParts: validParts.length > 0 ? validParts : undefined,
      }

      if (isEdit && booking) {
        const res = await api<{ booking: BookingDetail; quote?: Quote }>(`/api/bookings/${booking.id}`, { method: 'PATCH', body, user })
        toast({
          title: `Booking ${res.booking.reference} updated`,
          description: res.quote ? `Re-priced ${fmtMoney(res.quote.totalCharge, res.quote.currency)}` : 'Changes saved · quote unchanged',
        })
      } else {
        const res = await api<{ booking: { reference: string; requestedAwbNumber: string | null; priority: string }; quote: Quote }>('/api/bookings', { method: 'POST', body, user })
        toast({
          title: `Booking ${res.booking.reference} created`,
          description: `Quoted ${fmtMoney(res.quote.totalCharge, res.quote.currency)} · ${res.booking.priority.toLowerCase()} priority${res.booking.requestedAwbNumber ? ` · AWB ${res.booking.requestedAwbNumber}` : ''}`,
        })
      }
      onSaved()
      onBack()
    } catch (e) {
      toast({ title: isEdit ? 'Update rejected' : 'Booking rejected', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const sectionTitle = (n: string, title: string, extra?: ReactNode) => (
    <div className="flex items-center justify-between gap-2 mb-3">
      <div className="flex items-center gap-2">
        <span className="font-mono text-[10px] font-bold text-emerald-700 bg-emerald-700/10 rounded px-1.5 py-0.5">{n}</span>
        <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
      </div>
      {extra}
    </div>
  )

  const disabledAction = (label: string, tip: string) => (
    <Button variant="outline" size="sm" className="h-8 text-xs text-muted-foreground" disabled title={tip}>{label}</Button>
  )

  return (
    <div className="space-y-4 pb-2">
      {/* ---- page header (Back / title / status / issue) ---- */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="icon" onClick={onBack} title="Back to bookings list"><ArrowLeft className="h-4 w-4" /></Button>
          <div>
            <h2 className="text-lg font-bold tracking-tight leading-tight">
              {isEdit ? 'Current Booking' : 'Create Booking'}
              {isEdit && <span className="font-mono text-sm text-muted-foreground font-medium ml-2">{booking!.reference}</span>}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isEdit
                ? 'Amend the booked shipment · re-priced on save · before Full AWB & FOH'
                : 'Full reservation form · reference auto-generated on save'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isEdit ? (
            <TagBadge label={booking!.status} />
          ) : (
            <TagBadge label="PENDING" />
          )}
          <div className="text-xs text-muted-foreground">Issue: <span className="text-foreground font-medium">{fmtDate(isEdit ? booking!.createdAt : new Date().toISOString())}</span></div>
        </div>
      </div>

      {/* ---- 01 · shipment header: AWB · origin/dest · SRN · PLACI ---- */}
      <Card>
        <CardContent className="pt-4">
          {sectionTitle('01', 'Shipment header')}
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <HelpField
              label="AWB (optional)"
              rule="awbFull"
              mono
              value={form.requestedAwbNumber}
              onChange={(v) => set({ requestedAwbNumber: v })}
              placeholder="555-12345675"
              hint="Prefix + serial + check digit · linked to stock when issued"
            />
            <HelpField label="Origin" rule="airport" required mono upper maxLength={3} value={form.origin} onChange={(v) => set({ origin: v })} placeholder="LHE" hint="IATA 3-letter station" />
            <HelpField label="Dest" rule="airport" required mono upper maxLength={3} value={form.destination} onChange={(v) => set({ destination: v })} placeholder="DXB" hint="IATA 3-letter station" />
            <div className="space-y-1.5">
              <Label>SRN</Label>
              <Input value={form.srn} onChange={(e) => set({ srn: e.target.value })} placeholder="Shipper's reference no." className="font-mono" />
            </div>
            <div className="space-y-1.5">
              <Label>PLACI</Label>
              <Select value={form.placiStatus || 'NONE'} onValueChange={(v) => set({ placiStatus: v === 'NONE' ? '' : v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Not enrolled</SelectItem>
                  <SelectItem value="PACT-CA">PACT-CA</SelectItem>
                  <SelectItem value="PLACI-GB">PLACI-GB</SelectItem>
                  <SelectItem value="PLACI-UAE">PLACI-UAE</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>REF</Label>
              <Input value={form.externalRef} onChange={(e) => set({ externalRef: e.target.value })} placeholder="Agent's own reference" className="font-mono" />
            </div>
            <div className="space-y-1.5">
              <Label>Customs</Label>
              <Select value={form.customsStatus || 'NONE'} onValueChange={(v) => set({ customsStatus: v === 'NONE' ? '' : v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">Not specified</SelectItem>
                  <SelectItem value="CLEARED">Cleared</SelectItem>
                  <SelectItem value="IN_BOND">In bond</SelectItem>
                  <SelectItem value="TRANSIT">Transit</SelectItem>
                  <SelectItem value="FREE_ZONE">Free zone</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Type</Label>
              <div className="flex items-center gap-2">
                <Select value={form.shipmentType} onValueChange={(v) => set({ shipmentType: v })} disabled={form.isMaster}>
                  <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DIRECT">Direct</SelectItem>
                    <SelectItem value="CONSOL">Consol</SelectItem>
                  </SelectContent>
                </Select>
                <label className="flex items-center gap-1.5 text-xs whitespace-nowrap cursor-pointer">
                  <Checkbox checked={form.isMaster} onCheckedChange={(c) => set({ isMaster: c === true })} />
                  Is Master
                </label>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ---- 02 · agent & commercial ---- */}
      <Card>
        <CardContent className="pt-4">
          {sectionTitle('02', 'Agent & commercial')}
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1.5 lg:col-span-2">
              <Label>Agent / POS *</Label>
              <Select value={form.participantId} onValueChange={(v) => set({ participantId: v })}>
                <SelectTrigger><SelectValue placeholder="Select agent" /></SelectTrigger>
                <SelectContent>
                  {participants.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} · {p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Status</Label>
              <div className="flex items-center h-9 rounded-md border px-3 text-sm text-muted-foreground">
                {isEdit ? `${booking!.status} — changes save live` : 'PENDING — on save'}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Currency</Label>
              <div className="flex items-center h-9 rounded-md border px-3 text-sm font-mono" title="Set by the applied rate sheet">
                {quote?.currency ?? '—'}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Charges</Label>
              <Select value={form.paymentTerms} onValueChange={(v) => set({ paymentTerms: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="PREPAID">Prepaid</SelectItem>
                  <SelectItem value="COLLECT">Collect</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ---- 03 · cargo ---- */}
      <Card>
        <CardContent className="pt-4">
          {sectionTitle('03', 'Cargo')}
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <HelpField label="Pieces" rule="pieces" required inputMode="numeric" value={form.pieces} onChange={(v) => set({ pieces: v })} placeholder="4" />
            <HelpField label="Weight (kg)" rule="weight" required inputMode="decimal" value={form.grossWeightKg} onChange={(v) => set({ grossWeightKg: v })} placeholder="320" />
            <HelpField label="Volume (m³)" rule="volume" inputMode="decimal" value={form.volumeM3} onChange={(v) => set({ volumeM3: v })} placeholder="2.4" />
            <div className="space-y-1.5">
              <Label>Density (kg/m³)</Label>
              <div className="flex items-center h-9 rounded-md border px-3 text-sm font-mono" title="Gross weight ÷ volume — checked at DIM survey">{density ?? '—'}</div>
            </div>
            <HelpField
              label="Charge Weight (kg · override)"
              rule="weight"
              inputMode="decimal"
              value={form.chargeWeightOverrideKg}
              onChange={(v) => set({ chargeWeightOverrideKg: v })}
              placeholder="auto"
              hint="Leave empty for volumetric-vs-gross auto rating"
            />
            <div className="space-y-1.5">
              <Label>SLAC</Label>
              <Input value={form.slac} onChange={(e) => set({ slac: e.target.value })} placeholder="Shipper's load & count" />
            </div>
            <HelpField
              label="UN#"
              rule="unNumber"
              mono
              value={form.unNumber}
              onChange={(v) => set({ unNumber: v })}
              placeholder="2735"
              hint="Dangerous goods · sets DGR + NOTOC requirement"
            />
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select value={form.priority} onValueChange={(v) => set({ priority: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="LOW">Low</SelectItem>
                  <SelectItem value="NORMAL">Normal</SelectItem>
                  <SelectItem value="HIGH">High</SelectItem>
                  <SelectItem value="CRITICAL">Critical</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 lg:col-span-2">
              <Label>Commodity code</Label>
              <Select value={form.commodityCode} onValueChange={(v) => set({ commodityCode: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['GEN', 'PER', 'VAL', 'HEA', 'DGR', 'PHI', 'AVI', 'EAT'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 lg:col-span-2">
              <Label>Nature of goods</Label>
              <Input value={form.commodityDescription} onChange={(e) => set({ commodityDescription: e.target.value })} placeholder="e.g. Home textiles · bed linen" />
            </div>
          </div>
          {/* ---- DIM · unit-aware dimension entry (CM / IN) ---- */}
          <div className="mt-4 rounded-lg border bg-muted/30 p-3" ref={dimRef}>
            <div className="flex flex-wrap items-center gap-2">
              <Calculator className="h-3.5 w-3.5 text-primary" />
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">DIM · per-piece dimensions (L × W × H)</p>
              <div className="ml-auto flex items-center gap-1.5">
                {(['CM', 'IN'] as DimUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setDimUnit(u)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${dimUnit === u ? 'border-primary bg-primary/10 text-primary' : 'bg-card text-muted-foreground hover:bg-accent'}`}
                    title={u === 'CM' ? 'Metric: cm³ ÷ 6000 = kg' : 'Imperial: in³ ÷ 166 = lb → kg'}
                  >
                    {u === 'CM' ? 'cm (÷6000 → kg)' : 'in (÷166 → lb)'}
                  </button>
                ))}
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setDims((ds) => [...ds, { ...EMPTY_DIM }])}><Plus className="h-3 w-3 mr-1" /> Row</Button>
                <Button size="sm" className="h-7 text-xs" onClick={applyDims} disabled={!dimPreview}>Apply → Volume</Button>
              </div>
            </div>
            <div className="mt-2 space-y-1.5">
              <div className="grid grid-cols-[72px_72px_72px_64px_1fr] gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span>Length</span><span>Width</span><span>Height</span><span>Qty</span><span />
              </div>
              {dims.map((d, i) => (
                <div key={i} className="grid grid-cols-[72px_72px_72px_64px_1fr] gap-1.5">
                  <Input className="h-7 text-xs" inputMode="decimal" value={d.l} onChange={(e) => setDimLine(i, { l: e.target.value })} placeholder={dimUnit.toLowerCase()} />
                  <Input className="h-7 text-xs" inputMode="decimal" value={d.w} onChange={(e) => setDimLine(i, { w: e.target.value })} placeholder={dimUnit.toLowerCase()} />
                  <Input className="h-7 text-xs" inputMode="decimal" value={d.h} onChange={(e) => setDimLine(i, { h: e.target.value })} placeholder={dimUnit.toLowerCase()} />
                  <Input className="h-7 text-xs" inputMode="numeric" value={d.qty} onChange={(e) => setDimLine(i, { qty: e.target.value })} placeholder="pcs" />
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-red-600" onClick={() => setDims((ds) => (ds.length > 1 ? ds.filter((_, idx) => idx !== i) : [{ ...EMPTY_DIM }]))} title="Remove dim row"><Trash2 className="h-3 w-3" /></Button>
                </div>
              ))}
            </div>
            {dimPreview ? (
              <div className="mt-2 rounded-md border bg-card p-2 text-[11px]">
                {dimPreview.trace.map((t, i) => <p key={i} className="font-mono text-muted-foreground">{t}</p>)}
                <p className="mt-1">Volume <b>{dimPreview.volumeM3.toFixed(3)} m³</b> · volumetric <b>{dimPreview.volumetricKg} kg</b>{dimPreview.volumetricLb ? ` (${dimPreview.volumetricLb} lb)` : ''} · {dimPreview.divisorLabel} — standard volumetric rule</p>
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-muted-foreground">Enter dimensions to get volume + volumetric weight (cm ÷ 6000 → kg · inch ÷ 366 → kg · inch ÷ 166.67 → lb). Apply copies the volume into the Volume field above.</p>
            )}
          </div>

          {/* DIM / OCI / ULD / Irregularities / Availability / FVR — tool row */}
          <div className="flex flex-wrap items-center gap-2 mt-4 pt-3 border-t">
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => dimRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} title="Per-piece dimension entry · CM/IN unit-aware volumetric">DIM</Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => { osiRef.current?.focus(); osiRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }} title="OCI — Other Custom Information → OSI field">OCI</Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => partsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} title="ULD split groups panel">ULD</Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => routingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} title="Flight capacity & load factor">Availability</Button>
            {disabledAction('Irregularities', 'Discrepancies are raised in the Terminal Ops module after acceptance')}
            {disabledAction('FVR', 'FVR status messages flow via C-IMP in the Messaging module')}
          </div>
        </CardContent>
      </Card>

      {/* ---- 04 · flight routing + split groups ---- */}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardContent className="pt-4" ref={routingRef}>
            {sectionTitle('04', 'Flight routing')}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="h-8">Flight</TableHead>
                  <TableHead className="h-8">Origin</TableHead>
                  <TableHead className="h-8">Dest</TableHead>
                  <TableHead className="h-8">Carrier</TableHead>
                  <TableHead className="h-8">Flight Date</TableHead>
                  <TableHead className="h-8">Alloc</TableHead>
                  <TableHead className="h-8">Allotment</TableHead>
                  {isEdit && <TableHead className="h-8 text-right">Pieces</TableHead>}
                  {isEdit && <TableHead className="h-8 text-right">Weight</TableHead>}
                  {isEdit && <TableHead className="h-8 text-right">Volume</TableHead>}
                  {isEdit && <TableHead className="h-8">Status</TableHead>}
                  {isEdit && <TableHead className="h-8">Rcv.</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className="py-2 min-w-[190px]">
                    <Select value={form.flightId} onValueChange={(v) => {
                      const f = flightOptions.find((x) => x.id === v)
                      set({ flightId: v, origin: f?.origin ?? form.origin, destination: f?.destination ?? form.destination })
                    }}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="No flight yet" /></SelectTrigger>
                      <SelectContent>
                        {flightOptions.map((f) => <SelectItem key={f.id} value={f.id}>{f.flightNo} · {fmtDate(f.std)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="py-2 font-mono text-xs">{flightNow?.origin ?? '—'}</TableCell>
                  <TableCell className="py-2 font-mono text-xs">{flightNow?.destination ?? '—'}</TableCell>
                  <TableCell className="py-2 font-mono text-xs">SQX</TableCell>
                  <TableCell className="py-2 text-xs">{flightNow ? fmtDate(flightNow.std) : '—'}</TableCell>
                  <TableCell className="py-2">
                    <label className="flex items-center gap-1.5 text-xs cursor-pointer" title="Book against the agent's allotment">
                      <Checkbox checked={form.isAllotment} onCheckedChange={(c) => set({ isAllotment: c === true })} />
                      use
                    </label>
                  </TableCell>
                  <TableCell className="py-2 text-xs">
                    {matchingAllotment
                      ? <span className="font-mono">{Math.round(matchingAllotment.weightKg - matchingAllotment.usedWeightKg)} kg free · {matchingAllotment.flightNo}</span>
                      : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                  {/* edit mode: the shipment rides the assigned flight whole —
                      per-flight splits need the multi-leg routing model */}
                  {isEdit && <TableCell className="py-2 text-right text-xs">{form.pieces}</TableCell>}
                  {isEdit && <TableCell className="py-2 text-right text-xs">{form.grossWeightKg} kg</TableCell>}
                  {isEdit && <TableCell className="py-2 text-right text-xs">{form.volumeM3} m³</TableCell>}
                  {isEdit && <TableCell className="py-2"><TagBadge label={booking!.status} /></TableCell>}
                  {isEdit && (
                    <TableCell className="py-2 text-xs text-muted-foreground" title="Rcv. = freight on hand (FOH) — filled by warehouse acceptance after Full AWB issuance">—</TableCell>
                  )}
                </TableRow>
              </TableBody>
            </Table>
            {originDestMismatch && (
              <p className="text-[11px] text-red-600 mt-2">Origin/Dest {form.origin}-{form.destination} no longer match the assigned flight {booking!.flight!.flightNo} ({booking!.flight!.origin}-{booking!.flight!.destination}) — pick a flight for the new route or restore the station codes.</p>
            )}
            {flightNow && (
              <div className="mt-3 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Payload {(flightNow.bookedWeightKg ?? 0).toLocaleString()} / {flightNow.maxPayloadKg.toLocaleString()} kg{flightNow.maxVolumeM3 ? ` · ${(flightNow.bookedVolumeM3 ?? 0).toFixed(1)} / ${flightNow.maxVolumeM3} m³` : ''}</span>
                  {payloadPct !== null && <span className="font-mono">{payloadPct}%</span>}
                </div>
                {payloadPct !== null && <Progress value={payloadPct} className="h-1.5" />}
                <p className="text-[11px] text-muted-foreground">Capacity is re-checked inside the save transaction — overbooking is rejected server-side.</p>
              </div>
            )}
            {form.isAllotment && !matchingAllotment && (
              <p className="text-[11px] text-amber-600 mt-2">No active allotment matches this agent & flight — booking proceeds on regular tariff space.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4" ref={partsRef}>
            {sectionTitle(
              '05',
              'Split groups',
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setParts((p) => [...p, { ...EMPTY_PART }])}><Plus className="h-3 w-3 mr-1" /> Add</Button>,
            )}
            <div className="space-y-2">
              <div className="grid grid-cols-[1fr_72px_72px_1fr_28px] gap-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">
                <span>Group</span><span className="text-right">Weight</span><span className="text-right">Volume</span><span>ULD</span><span />
              </div>
              {parts.map((p, i) => (
                <div key={i} className="grid grid-cols-[1fr_72px_72px_1fr_28px] gap-1.5">
                  <Input className="h-8 text-xs" value={p.group} onChange={(e) => setPart(i, { group: e.target.value })} placeholder="e.g. Pallet A" />
                  <Input className="h-8 text-xs text-right" inputMode="decimal" value={p.weightKg} onChange={(e) => setPart(i, { weightKg: e.target.value })} placeholder="kg" />
                  <Input className="h-8 text-xs text-right" inputMode="decimal" value={p.volumeM3} onChange={(e) => setPart(i, { volumeM3: e.target.value })} placeholder="m³" />
                  <Input className="h-8 text-xs font-mono" value={p.uld} onChange={(e) => setPart(i, { uld: e.target.value.toUpperCase() })} placeholder="AKE12345SQ" />
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-red-600" onClick={() => setParts((ps) => (ps.length > 1 ? ps.filter((_, idx) => idx !== i) : [{ ...EMPTY_PART }]))} title="Remove row"><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground mt-3">Breakdown of pallets / loose pieces — stored with the booking and printed on documents.</p>
          </CardContent>
        </Card>
      </div>

      {/* ---- 06 · parties & handling ---- */}
      <Card>
        <CardContent className="pt-4">
          {sectionTitle('06', 'Parties & handling')}
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Shipper</Label>
              <Input value={form.shipperName} onChange={(e) => set({ shipperName: e.target.value })} placeholder="Shipper name (carried to the AWB)" />
            </div>
            <div className="space-y-1.5">
              <Label>Consignee</Label>
              <Input value={form.consigneeName} onChange={(e) => set({ consigneeName: e.target.value })} placeholder="Consignee name (carried to the AWB)" />
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <Label>SHC — special handling codes</Label>
            <div className="flex flex-wrap gap-1.5">
              {SHC_CHIPS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => toggleChip(c)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-mono transition-colors ${
                    shcChips.includes(c)
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-background text-muted-foreground hover:border-emerald-700/50 hover:text-emerald-700'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            <Input
              value={form.shcCustom}
              onChange={(e) => set({ shcCustom: e.target.value })}
              placeholder="Other codes, comma separated (e.g. RCY, RFL)"
              className="font-mono text-xs mt-1"
            />
            {specialHandlingCodes !== '' && !FIELD_RULES.shc(specialHandlingCodes).ok && (
              <p className="text-[11px] text-red-600">{FIELD_RULES.shc(specialHandlingCodes).msg}</p>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-2 mt-4">
            <div className="space-y-1.5">
              <Label>Product</Label>
              <Input value={form.product} onChange={(e) => set({ product: e.target.value })} placeholder="e.g. Pharma Express" />
            </div>
            <div className="space-y-1.5">
              <Label>Price class</Label>
              <Select value={form.priceClass} onValueChange={(v) => set({ priceClass: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="STANDARD">Standard tariff</SelectItem>
                  <SelectItem value="CONTRACT">Contract rate</SelectItem>
                  <SelectItem value="SPOT">Spot deal</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <Label>Handling instructions</Label>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => quoteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} title="Re-price with the current inputs"><Calculator className="h-3 w-3 mr-1" /> Calc Rate</Button>
            </div>
            <Textarea rows={2} value={form.handlingNotes} onChange={(e) => set({ handlingNotes: e.target.value })} placeholder="Operational handling instructions printed on the AWB" />
          </div>

          <div className="grid gap-3 md:grid-cols-2 mt-4">
            <div className="space-y-1.5">
              <Label>OSI — other service information</Label>
              <Textarea ref={osiRef} rows={2} value={form.osi} onChange={(e) => set({ osi: e.target.value })} placeholder="OCI/OSI notes to downstream stations" />
            </div>
            <div className="space-y-1.5">
              <Label>IATA note</Label>
              <Input value={form.iataNote} onChange={(e) => set({ iataNote: e.target.value })} placeholder="Remark line under handling (IATA format)" />
              <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
                <Checkbox checked={form.eAwb} onCheckedChange={(c) => set({ eAwb: c === true })} />
                e-AWB (paperless FWB workflow — no printed MAWB)
              </label>
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <Label>Remarks</Label>
            <Textarea rows={2} value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} placeholder="Internal remarks — not printed on documents" />
          </div>
        </CardContent>
      </Card>

      {/* ---- 07 · projected revenue (live quote) ---- */}
      {showQuote && (
        <Card ref={quoteRef}>
          <CardContent className="pt-4">
            {sectionTitle('07', 'Projected revenue', quoteLoading ? <span className="text-xs text-muted-foreground">pricing…</span> : undefined)}
            {quote ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-emerald-700" />
                    <span className="font-semibold">Total {fmtMoney(quote.totalCharge, quote.currency)}</span>
                    {quote.contractApplied && <TagBadge label="CONTRACT" text="contract rate" />}
                    {quote.ratingUpApplied && <span className="text-amber-600 text-xs font-semibold">rating-up</span>}
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    {quote.appliedRateType}{quote.appliedWeightBreak ?? ''}{quote.ratePerKg ? ` @ ${quote.ratePerKg}/kg` : ''} · {quote.weightBasis.toLowerCase()}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Chargeable {quote.chargeableWeightKg} kg · volumetric {quote.volumetricWeightKg} kg · weight charge {fmtMoney(quote.weightCharge, quote.currency)} · valuation {fmtMoney(quote.valuationCharge, quote.currency)} · other (agent) {fmtMoney(quote.otherChargesDueAgent, quote.currency)}
                </p>
                {overrideEstimate && (
                  <p className="text-xs text-amber-600 font-medium">
                    Manual charge weight {overrideEstimate.kg} kg applied at save → estimated total ≈ {fmtMoney(overrideEstimate.total, quote.currency)}
                  </p>
                )}
                {quote.trace.slice(0, 5).map((t, i) => <p key={i} className="font-mono text-[10px] text-muted-foreground">{t}</p>)}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Enter origin, destination and gross weight — the live quote appears here automatically.</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---- action bar ---- */}
      <div className="sticky bottom-0 z-20 rounded-xl border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 p-2 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={saveBooking} disabled={!canSubmit} className="h-8 text-xs">
            <Save className="h-3.5 w-3.5 mr-1" />
            {saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Create Booking'}
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={resetForm}><RotateCcw className="h-3 w-3 mr-1" /> Reset</Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setShowQuote((s) => !s)}><TrendingUp className="h-3 w-3 mr-1" /> Projected Revenue</Button>
          {isEdit && disabledAction('Full AWB', 'Issue the full AWB (FWB) from the AWB & Docs module after this booking is confirmed')}
          <div className="hidden sm:block flex-1" />
          {disabledAction('FFA Query', 'FFA (FFR/FFB) exchange lives in the Messaging module once the booking is saved')}
          {disabledAction('Send Msg', 'Open the saved booking → Messaging module')}
          {disabledAction('History', 'History is available after the booking is saved')}
          {disabledAction('Prints', 'Print Center generates documents for saved bookings')}
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={onBack}>Cancel</Button>
        </div>
      </div>
    </div>
  )
}
