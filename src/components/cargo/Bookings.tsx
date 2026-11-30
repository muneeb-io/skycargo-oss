'use client'

/**
 * Bookings module — two views:
 *   · list  : reservation table (CargoSpot "current booking" list — restyle pending)
 *   · form  : BookingForm in create mode (New Booking) or edit mode
 *             ("Current Booking" — amend a booked shipment before Full AWB & FOH)
 *
 * `initialView` lets the Operations menu open the same component from two
 * menu entries: "Booking" lands on the entry form (initialView="create"),
 * "Update Booking" lands on the amendable list (default "list").
 */

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useToast } from '@/hooks/use-toast'
import { Plus, RefreshCw, FileText, Pencil } from 'lucide-react'
import { TagBadge } from './shared'
import { fmtDate, fmtMoney, api, type DemoUser } from './client-api'
import { usePagePrefs } from './usePagePrefs'
import { BookingForm, type BookingDetail } from './BookingForm'

interface Booking {
  id: string
  reference: string
  origin: string
  destination: string
  pieces: number
  grossWeightKg: number
  volumeM3: number
  commodityCode: string
  commodityDescription: string
  specialHandlingCodes: string
  status: string
  paymentTerms: string
  quotedTotalCharge: number | null
  quotedCurrency: string
  isTemplate: boolean
  templateName: string | null
  isDgr: boolean
  participant: { code: string; name: string }
  flight: { flightNo: string; origin: string; destination: string; std: string } | null
  awb: { number: string; status: string } | null
  createdAt: string
}

export function Bookings({ user, refreshToken, onChanged, initialView = 'list' }: { user: DemoUser; refreshToken: number; onChanged: () => void; initialView?: 'list' | 'create' }) {
  const { toast } = useToast()
  // per-page customization (Customize menu · saved per login): column
  // visibility, pre-filled status query (Cargospot "Set Default Queries"),
  // and the delete-confirmation switch for the Cancel action
  const { prefs, loaded: prefsLoaded } = usePagePrefs('bookings')
  const [view, setView] = useState<'list' | 'create' | 'edit'>(initialView)
  const [editId, setEditId] = useState<string | null>(null)
  const [editBooking, setEditBooking] = useState<BookingDetail | undefined>(undefined)
  const [bookings, setBookings] = useState<Booking[]>([])
  const [statusFilter, setStatusFilter] = useState('all')
  const [busyId, setBusyId] = useState<string | null>(null)

  // default query value applied once (user may still change the filter)
  const [defaultApplied, setDefaultApplied] = useState(false)
  useEffect(() => {
    if (prefsLoaded && !defaultApplied) {
      const dq = prefs.defaultQuery.status?.toUpperCase()
      if (dq && ['all', 'PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(dq)) setStatusFilter(dq)
      setDefaultApplied(true)
    }
  }, [prefsLoaded, prefs.defaultQuery.status, defaultApplied])

  const load = useCallback(async () => {
    try {
      const b = await api<{ bookings: Booking[] }>(`/api/bookings${statusFilter !== 'all' ? `?status=${statusFilter}` : ''}`)
      setBookings(b.bookings)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
    }
  }, [statusFilter, toast])

  useEffect(() => {
    load()
  }, [load, refreshToken])

  const backToList = () => {
    setView('list')
    setEditId(null)
    setEditBooking(undefined)
    load()
  }

  const openEdit = async (id: string) => {
    setEditId(id)
    setEditBooking(undefined)
    setView('edit')
    try {
      const r = await api<{ booking: BookingDetail }>(`/api/bookings/${id}`, { user })
      setEditBooking(r.booking)
    } catch (e) {
      toast({ title: 'Load failed', description: (e as Error).message, variant: 'destructive' })
      backToList()
    }
  }

  const act = async (id: string, action: 'confirm' | 'cancel') => {
    // Cargospot "Delete Confirmation Switch" — the Customize menu toggles it
    if (action === 'cancel' && prefs.deleteConfirm) {
      if (!window.confirm('Cancel this booking? The reserved flight space will be released.')) return
    }
    setBusyId(id)
    try {
      await api(`/api/bookings/${id}/${action}`, { method: 'POST', user })
      toast({ title: `Booking ${action === 'confirm' ? 'confirmed' : 'cancelled'}`, description: action === 'confirm' ? 'Confirmation email queued to agent' : 'Space released' })
      onChanged()
      load()
    } catch (e) {
      toast({ title: `${action} failed`, description: (e as Error).message, variant: 'destructive' })
    } finally {
      setBusyId(null)
    }
  }

  if (view === 'create') {
    return (
      <BookingForm
        user={user}
        onBack={backToList}
        onSaved={onChanged}
      />
    )
  }

  if (view === 'edit') {
    if (!editBooking) {
      return (
        <div className="py-16 text-center text-sm text-muted-foreground">Loading booking…</div>
      )
    }
    return (
      <BookingForm
        user={user}
        booking={editBooking}
        key={editId ?? 'edit'}
        onBack={backToList}
        onSaved={onChanged}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              {['all', 'PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'].map((s) => (
                <SelectItem key={s} value={s}>{s === 'all' ? 'All statuses' : s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" onClick={() => load()} title="Refresh"><RefreshCw className="h-4 w-4" /></Button>
        </div>
        <Button onClick={() => setView('create')}><Plus className="h-4 w-4 mr-1" /> New Booking</Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="max-h-[68vh] overflow-auto scroll-thin">
            <Table>
              <TableHeader className="sticky top-0 bg-card z-10">
                <TableRow>
                  <TableHead>Reference</TableHead>
                  {!prefs.columns.agent?.hidden && <TableHead>Agent</TableHead>}
                  {!prefs.columns.route?.hidden && <TableHead>Route</TableHead>}
                  {!prefs.columns.flight?.hidden && <TableHead>Flight</TableHead>}
                  <TableHead className="text-right">Pieces / Weight</TableHead>
                  {!prefs.columns.quote?.hidden && <TableHead className="text-right">Quote</TableHead>}
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bookings.length === 0 && (
                  <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No bookings found</TableCell></TableRow>
                )}
                {bookings.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <div className="font-mono text-xs font-medium">{b.reference}</div>
                      {b.isTemplate && <span className="text-[10px] text-muted-foreground">template: {b.templateName}</span>}
                      {b.isDgr && <TagBadge label="DGR" text="DGR" />}
                    </TableCell>
                    {!prefs.columns.agent?.hidden && <TableCell className="text-xs">{b.participant.name}<div className="text-[10px] text-muted-foreground font-mono">{b.participant.code}</div></TableCell>}
                    {!prefs.columns.route?.hidden && <TableCell className="font-mono text-xs">{b.origin}-{b.destination}</TableCell>}
                    {!prefs.columns.flight?.hidden && <TableCell className="text-xs">{b.flight ? <><span className="font-mono">{b.flight.flightNo}</span><div className="text-[10px] text-muted-foreground">{fmtDate(b.flight.std)}</div></> : <span className="text-muted-foreground">unassigned</span>}</TableCell>}
                    <TableCell className="text-right text-xs">{b.pieces} pcs<div className="text-[10px] text-muted-foreground">{b.grossWeightKg} kg · {b.volumeM3} m³</div></TableCell>
                    {!prefs.columns.quote?.hidden && <TableCell className="text-right text-xs">{fmtMoney(b.quotedTotalCharge, b.quotedCurrency)}<div className="text-[10px] text-muted-foreground">{b.paymentTerms.toLowerCase()}</div></TableCell>}
                    <TableCell>
                      <div className="flex flex-col gap-1 items-start">
                        <TagBadge label={b.status} />
                        {b.awb && <span className="font-mono text-[10px] text-muted-foreground">AWB {b.awb.number}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {/* amendable until AWB issuance / terminal states —
                            the guard is re-enforced server-side on PATCH */}
                        {['PENDING', 'CONFIRMED'].includes(b.status) && !b.awb && (
                          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openEdit(b.id)} title="Current Booking — amend before Full AWB & FOH">
                            <Pencil className="h-3 w-3 mr-1" /> Update
                          </Button>
                        )}
                        {b.status === 'PENDING' && (
                          <>
                            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busyId === b.id} onClick={() => act(b.id, 'confirm')}>Confirm</Button>
                            <Button size="sm" variant="outline" className="h-7 text-xs text-red-600" disabled={busyId === b.id} onClick={() => act(b.id, 'cancel')}>Cancel</Button>
                          </>
                        )}
                        {b.status === 'CONFIRMED' && !b.awb && (
                          <span className="text-[11px] text-muted-foreground flex items-center gap-1"><FileText className="h-3 w-3" /> ready for AWB</span>
                        )}
                        {b.awb && <span className="text-[11px] text-muted-foreground">see AWB module</span>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
