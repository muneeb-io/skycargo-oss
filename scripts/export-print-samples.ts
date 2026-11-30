// Export printable document samples (exact HTML the UI print engine renders)
// from live API data -> download/ as .html files, ready to print.
import { awbFormHtml, labelsHtml } from '../src/lib/cargo/print-docs'

const BASE = 'http://localhost:3000'
const TOKEN = process.env.TOKEN!
const AWB = '555-45600155'

interface AwbResp { awb: Record<string, string | number | boolean | null | undefined> & { awbLines?: Array<Record<string, unknown>> } }

async function main() {
  const res = await fetch(`${BASE}/api/awb/${AWB}`, { headers: { Authorization: `Bearer ${TOKEN}` } })
  if (!res.ok) throw new Error(`API ${res.status}`)
  const d = (await res.json()) as AwbResp
  const a = d.awb
  const s = (k: string) => (a[k] as string | undefined) ?? ''
  const n = (k: string) => (a[k] as number | undefined) ?? 0

  const form = awbFormHtml({
    number: a.number as string, airlinePrefix: a.airlinePrefix as string,
    serialNumber: a.serialNumber as string, checkDigit: a.checkDigit as number,
    origin: a.origin as string, destination: a.destination as string, status: a.status as string,
    currency: a.currency as string, paymentTerms: a.paymentTerms as string,
    chargesCode: s('chargesCode'), shipperName: a.shipperName as string, shipperAddress: s('shipperAddress'),
    shipperAccountNumber: s('shipperAccountNumber'), consigneeName: a.consigneeName as string,
    consigneeAddress: s('consigneeAddress'), consigneeAccountNumber: s('consigneeAccountNumber'),
    agentName: s('agentName'), agentCity: s('agentCity'), agentIataCode: s('agentIataCode'),
    agentAccountNumber: s('agentAccountNumber'), requestedRouting: s('requestedRouting'),
    accountingInformation: s('accountingInformation'), routingTo1: s('routingTo1'), routingBy1: s('routingBy1'),
    routingTo2: s('routingTo2'), routingBy2: s('routingBy2'), routingAirportOfDest: s('routingAirportOfDest'),
    issuingCarrierName: s('issuingCarrierName') || 'SkyCargo Express',
    issuingCarrierAddress: s('issuingCarrierAddress') || 'Jinnah International Airport, Karachi, PK',
    declaredValueCarriage: n('declaredValueCarriage'), declaredValueCustoms: n('declaredValueCustoms'),
    insuranceValue: n('insuranceValue'), handlingInfo: s('handlingInfo'), specialHandlingCodes: s('specialHandlingCodes'),
    weightCharge: n('weightCharge'), valuationCharge: n('valuationCharge'),
    otherChargesDueAgent: n('otherChargesDueAgent'), otherChargesDueCarrier: n('otherChargesDueCarrier'),
    totalCharge: n('totalCharge'), awbFlightNo: s('awbFlightNo'), awbFlightDate: s('awbFlightDate') || null,
    executionDate: s('executionDate') || null, executionPlace: s('executionPlace') || 'LHE',
    pieces: a.pieces as number, grossWeightKg: a.grossWeightKg as number,
    awbLines: (a.awbLines ?? []).map((l) => ({
      pieces: l.pieces as number, grossWeightKg: l.grossWeightKg as number, rateClass: l.rateClass as string,
      commodityItemNo: l.commodityItemNo as string | undefined, chargeableWeightKg: l.chargeableWeightKg as number,
      ratePerKg: l.ratePerKg as number, total: l.total as number, natureOfGoods: l.natureOfGoods as string,
      hsCode: l.hsCode as string | undefined, dimensions: l.dimensions as string | undefined,
    })),
    otherCharges: [],
  })
  await Bun.write('download/print-sample-awb-600a.html', form)

  const labels = labelsHtml({
    number: a.number as string, origin: a.origin as string, destination: a.destination as string,
    pieces: a.pieces as number, grossWeightKg: a.grossWeightKg as number, consigneeName: a.consigneeName as string,
    awbLines: (a.awbLines ?? []).map((l) => ({ pieces: l.pieces as number, natureOfGoods: l.natureOfGoods as string, hsCode: l.hsCode as string | undefined })),
    isDgr: Boolean(a.isDgr), specialHandlingCodes: s('specialHandlingCodes'),
  })
  await Bun.write('download/print-sample-piece-labels.html', labels)
  console.log('exported: download/print-sample-awb-600a.html + print-sample-piece-labels.html')
}
void main()
