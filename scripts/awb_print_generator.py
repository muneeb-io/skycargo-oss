#!/usr/bin/env python3
"""
IATA AWB Print Generator (per user's uploaded 'Air waybill form.doc' layout)
- Exact replica of the standard IATA master AWB box grid (A4 portrait)
- Data-driven: awb_data dict -> HTML -> (PDF rendered separately via html2poster.js)
- AWB number: IATA prefix + 7-digit serial + Mod-7 check digit (Resolution 600a)
- Sample shipment is built from the committed SSIM W26 sample file:
  SQX149 MUX->DMM, Fri 06NOV26, STD 2115 +0500, STA 2315 +0300, A320, Y174 seats
"""
import json

# ---------------------------------------------------------------- AWB number
def mod7_check(serial: int) -> int:
    """IATA AWB check digit = serial (7 digits) mod 7."""
    return serial % 7


def awb_number(prefix: str, serial: int) -> str:
    return f"{prefix}-{serial:07d}{mod7_check(serial)}"


# self-test against known-good example (Emirates 176-12345675)
assert mod7_check(1234567) == 5, "Mod-7 self-test failed"
_awb = awb_number("214", 4917385)  # 4917385 % 7 = 4
assert _awb == "214-49173854", _awb

# ---------------------------------------------------------------- sample data
# Flight facts come straight from download/ssim_local_w26_parsed.json (record seq 000011/000003):
#   SQX149 rot01 2026-11-06, MUX 2115 (+0500) -> DMM 2315 (+0300), A320, F000C000Y174
DATA = {
    "awbNumber": _awb,
    "prefix": "214",
    "carrier": "PAKISTAN INTERNATIONAL AIRLINES CORPORATION",
    "shipper": {
        "nameAddress": "AL-MADINA TEXTILE EXPORTS (PVT) LTD.\n3RD FLOOR, TRADE CENTRE, ABDALI ROAD\nMULTAN 60000, PAKISTAN\nTEL: +92-61-478 1200",
        "account": "ME-10247",
    },
    "consignee": {
        "nameAddress": "GULF FABRICS TRADING CO. LLC\nKING SAUD STREET, AL DANA TOWER\nDAMMAM 32241, SAUDI ARABIA\nTEL: +966-13-834 5577",
        "account": "GFT-8891",
    },
    "agent": {
        "nameCity": "SKYCARGO CARGO SERVICES, MULTAN AIRPORT, MULTAN, PAKISTAN",
        "iataCode": "2104102",
        "accountNo": "PK-MUX-0047",
    },
    "accountingInformation": "FULL PREPAID - CASS domestic settlement. NO CREDIT.",
    "airportOfDeparture": "MULTAN INTL (MUX)",
    "requestedRouting": "MUX - DMM  NON-STOP",
    "referenceNumber": "SHP-REF TX-2026-1147",
    "optionalShippingInfo": "PICK-UP 05 NOV 2026 1400L. SHIPPER'S PACKING SOUND. CONTACT: CARGO OPS +92-61-478 1200.",
    "routing": {"to1": "DMM", "by1": "KHI", "to2": "", "by2": "", "to3": "", "by3": ""},
    "currency": "PKR",
    "chgsCode": "PP",
    "wtval": "PPD",          # PPD | COLL
    "other": "PPD",          # PPD | COLL
    "declaredValueCarriage": "NVD",
    "declaredValueCustoms": "NVD",
    "airportOfDestination": "DAMMAM INTL (DMM)",
    "flightDate1": "SQX149/06NOV",
    "flightDate2": "SQX149/06NOV26",
    "amountOfInsurance": "NIL",
    "handlingInformation": "NOTIFY CONSIGNEE ON ARRIVAL - TEL +966-13-834 5577.\nNO DANGEROUS GOODS. NOT RESTRICTED (NOTRG). ALL DOCUMENTS ATTACHED.",
    "sci": "",
    "ratingLine": {
        "pieces": "12",
        "rcp": "",
        "gross": "850.0",
        "unit": "K",  # K = kg
        "rateClass": "Q500",
        "commodityItemNo": "-",
        "chargeable": "850.0",
        "rate": "485.00",
        "total": "412250.00",
        "natureAndQuantity": "TEXTILE FABRIC ROLLS (WOVEN COTTON)\nHS 5208.12\n12 PKGS IN 12 CTNS\nDIMS EACH 60 X 60 X 50 CM\nVOL 2.16 CBM",
    },
    "otherCharges": [{"code": "AW", "amount": "1,500.00"}],  # AW = Air Waybill fee, due carrier
    "charges": {
        "prepaid": {
            "weightCharge": "412,250.00",
            "valuationCharge": "NIL",
            "tax": "NIL",
            "totalOtherDueAgent": "NIL",
            "totalOtherDueCarrier": "1,500.00",
            "total": "413,750.00",
        },
        "collect": {
            "weightCharge": "NIL",
            "valuationCharge": "NIL",
            "tax": "NIL",
            "totalOtherDueAgent": "NIL",
            "totalOtherDueCarrier": "NIL",
            "total": "NIL",
        },
    },
    "currencyConversion": "",
    "ccChargesDestCurrency": "",
    "chargesAtDestination": "",
    "totalCollectCharges": "",
    "executedOn": "05 NOV 2026",
    "executedAt": "MULTAN, PAKISTAN",
    "flightFacts": "SQX149 rot01 06NOV26 MUX 2115L(+0500) -> DMM 2315L(+0300) A320 (SSIM W26, ref 10022650)",
}

# arithmetic self-check
assert 485.00 * 850.0 == 412250.00
assert 412250.00 + 1500.00 == 413750.00


# ---------------------------------------------------------------- HTML helpers
def esc(s: str) -> str:
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def mono_multiline(s: str, cls: "str = 'data'") -> str:
    lines = (s or "").split("\n")
    return f'<div class="{cls}">' + "<br>".join(esc(l) for l in lines) + "</div>"


def ppd_collay(selected: str) -> str:
    """Tiny PPD/COLL selector stack; selected gets black fill."""
    def cell(code):
        sel = code == selected
        style = "background:#000;color:#fff;" if sel else ""
        return f'<div class="pc { "on" if sel else "" }" style="{style}">{code}</div>'
    return f'<div class="pcwrap">{cell("PPD")}{cell("COLL")}</div>'


def build_html(d: dict) -> str:
    r = d["ratingLine"]
    cond_text = (
        "It is agreed that the goods described herein are accepted in apparent good order and "
        "condition (except as noted) for carriage SUBJECT TO THE CONDITIONS OF CONTRACT ON THE "
        "REVERSE HEREOF. ALL GOODS MAY BE CARRIED BY ANY OTHER MEANS INCLUDING ROAD OR ANY OTHER "
        "CARRIER UNLESS SPECIFIC CONTRARY INSTRUCTIONS ARE GIVEN HEREON BY THE SHIPPER, AND "
        "SHIPPER AGREES THAT THE SHIPMENT MAY BE CARRIED VIA INTERMEDIATE STOPPING PLACES WHICH "
        "THE CARRIER DEEMS APPROPRIATE. THE SHIPPER'S ATTENTION IS DRAWN TO THE NOTICE CONCERNING "
        "CARRIER'S LIMITATION OF LIABILITY. Shipper may increase such limitation of liability by "
        "declaring a higher value for carriage and paying a supplemental charge if required."
    )
    usa_text = (
        "(For U.S.A. use only) These commodities, technology or software were exported from the "
        "United States in accordance with the Export Administration Regulations. Diversion "
        "contrary to U.S.A. law prohibited."
    )
    ins_text = (
        "INSURANCE \u2013 If Carrier offers insurance, and such insurance is requested in "
        "accordance with the conditions thereof, indicate amount to be insured in figures in box "
        "marked \u201cAmount of Insurance\u201d"
    )
    cert_text = (
        "Shipper certifies that the particulars on the face hereof are correct and that insofar as "
        "any part of the consignment contains dangerous goods, such part is properly described by "
        "name and is in proper condition for carriage by according to the applicable Dangerous "
        "Goods Regulations."
    )

    awb_num_disp = d["awbNumber"].replace("-", " ")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Air Waybill {d['awbNumber']}</title>
<style>
  @page {{ size: 210mm 297mm; margin: 0; }}
  html, body {{ margin: 0; padding: 0; background: #ffffff; }}
  .poster {{
    width: 210mm; height: 297mm; background: #ffffff; color: #000;
    font-family: 'Liberation Sans', Arial, sans-serif;
    box-sizing: border-box; padding: 7mm 8mm; position: relative;
  }}
  * {{ box-sizing: border-box; }}
  .lbl {{ font-size: 5.8px; letter-spacing: .02em; text-transform: uppercase;
          padding: 1px 2px 0 2px; line-height: 1.25; }}
  .data {{ font-family: 'Liberation Mono', 'DejaVu Sans Mono', monospace;
           font-size: 7.6px; line-height: 1.45; padding: 1.5px 2.5px; white-space: nowrap;
           overflow: visible; }}
  .data.wrap {{ white-space: normal; }}
  .box {{ border: 1px solid #000; position: relative; }}
  .row {{ display: flex; width: 100%; }}
  .col {{ position: relative; min-width: 0; }}
  .cond {{ font-size: 5.7px; line-height: 1.4; text-align: justify; padding: 2px 3px; }}
  .tiny {{ font-size: 5.4px; line-height: 1.35; }}
  .title-blk {{ padding: 2px 3px; }}
  .title-blk .nn {{ font-size: 6.4px; text-align: center; letter-spacing: .04em; }}
  .title-blk .awbt {{ font-size: 13.5px; font-weight: bold; text-align: center;
                      letter-spacing: .12em; margin: 1px 0 0; }}
  .title-blk .acn {{ font-size: 6.2px; text-align: center; margin-bottom: 2px; }}
  .title-blk .iss {{ font-size: 6.4px; }}
  .title-blk .carrier {{ font-size: 7.2px; font-weight: bold; margin-bottom: 2px; }}
  .awbno {{ border: 1.4px solid #000; text-align: center; font-family: 'Liberation Mono','DejaVu Sans Mono',monospace;
            font-size: 10.5px; font-weight: bold; letter-spacing: .18em; padding: 1.5px 2px; margin: 2px 0; }}
  .copies {{ font-size: 5.6px; text-align: center; margin-top: 1px; }}
  /* routing strip */
  .rlabel {{ font-size: 5.2px; text-align: center; border-bottom: 1px solid #000;
             padding: 1px 0; line-height: 1.2; }}
  .rval  {{ font-family: 'Liberation Mono','DejaVu Sans Mono',monospace; font-size: 8.6px;
            text-align: center; padding-top: 2.5px; }}
  .pcwrap {{ display: flex; flex-direction: column; height: 100%; }}
  .pc {{ flex: 1; display: flex; align-items: center; justify-content: center;
         font-size: 5.2px; border-bottom: 1px solid #000; }}
  .pc:last-child {{ border-bottom: none; }}
  .pc.on {{ font-weight: bold; }}
  /* rating strip */
  .rl {{ border-right: 1px solid #000; display: flex; flex-direction: column; }}
  .rl .rlabel {{ flex: 0 0 auto; }}
  .rl .fill {{ flex: 1 1 auto; padding: 2px; }}
  .rl .data {{ font-size: 8.8px; }}
  .nature .data {{ white-space: normal; font-size: 7.8px; }}
  /* charges */
  .chg-row {{ display: flex; border-bottom: 1px solid #000; }}
  .chg-row:last-child {{ border-bottom: none; }}
  .chg-lbl {{ font-size: 6.2px; display: flex; align-items: center; padding: 0 3px; }}
  .chg-val {{ font-family: 'Liberation Mono','DejaVu Sans Mono',monospace; font-size: 7.6px;
              display: flex; align-items: center; justify-content: flex-end; padding: 0 3px; }}
  .dotline {{ border-bottom: 1px dotted #555; margin: 2px 4px 0 4px; }}
  .siglbl {{ font-size: 5.6px; text-align: center; margin-top: 1px; }}
  .kgcircle {{ display: inline-flex; align-items: center; justify-content: center;
               width: 11px; height: 11px; border: 1.3px solid #000; border-radius: 50%;
               font-size: 5.4px; font-weight: bold; }}
  .unitstack {{ display: flex; flex-direction: column; align-items: center;
                justify-content: center; gap: 2px; padding: 2px 0; }}
  .unitstack .lb {{ font-size: 5.4px; }}
</style>
</head>
<body>
<div class="poster">
<div style="display:flex; flex-direction:column; height:283mm;">

  <!-- ============ ROW 1 : Shipper / Account / AWB title ============ -->
  <div class="row" style="height:30mm;">
    <div class="col box" style="width:55%;">
      <div class="lbl">Shipper's Name and Address</div>
      {mono_multiline(d['shipper']['nameAddress'], 'data wrap')}
    </div>
    <div class="col" style="width:23%; border:none;">
      <div class="box" style="height:12mm;">
        <div class="lbl">Shipper's Account Number</div>
        <div class="data">{esc(d['shipper']['account'])}</div>
      </div>
    </div>
    <div class="col box" style="width:22%;">
      <div class="title-blk">
        <div class="nn">Not negotiable</div>
        <div class="awbt">Air Waybill</div>
        <div class="acn">(Air Consignment Note)</div>
        <div class="iss">Issued by</div>
        <div class="carrier">{esc(d['carrier'])}</div>
        <div class="awbno">{esc(awb_num_disp)}</div>
      </div>
    </div>
  </div>

  <!-- ============ ROW 2 : Consignee / Account / Conditions ============ -->
  <div class="row" style="height:32mm; margin-top:1.2mm;">
    <div class="col box" style="width:55%;">
      <div class="lbl">Consignee's Name and Address</div>
      {mono_multiline(d['consignee']['nameAddress'], 'data wrap')}
    </div>
    <div class="col" style="width:23%; border:none;">
      <div class="box" style="height:12mm;">
        <div class="lbl">Consignee's Account Number</div>
        <div class="data">{esc(d['consignee']['account'])}</div>
      </div>
    </div>
    <div class="col box" style="width:22%;">
      <div class="copies">Copies 1,2 and 3 of this Air Waybill are originals and have the same validity</div>
      <div class="cond">{cond_text}</div>
    </div>
  </div>

  <!-- ============ ROW 3 : Agent / Accounting Information ============ -->
  <div class="row" style="height:9.5mm; margin-top:1.2mm;">
    <div class="col box" style="width:55%;">
      <div class="lbl">Issuing Carrier's Agent Name and City</div>
      <div class="data">{esc(d['agent']['nameCity'])}</div>
    </div>
    <div class="col box" style="width:45%; border-left:none;">
      <div class="lbl">Accounting Information</div>
      <div class="data">{esc(d['accountingInformation'])}</div>
    </div>
  </div>

  <!-- ============ ROW 4 : Agent IATA code / Account No. ============ -->
  <div class="row" style="height:7.5mm;">
    <div class="col box" style="width:27.5%;">
      <div class="lbl">Agent's IATA Code</div>
      <div class="data">{esc(d['agent']['iataCode'])}</div>
    </div>
    <div class="col box" style="width:27.5%; border-left:none;">
      <div class="lbl">Account No.</div>
      <div class="data">{esc(d['agent']['accountNo'])}</div>
    </div>
    <div class="col box" style="width:45%; border-left:none;"></div>
  </div>

  <!-- ============ ROW 5 : Airport of departure / Ref / Optional ============ -->
  <div class="row" style="height:10mm; margin-top:1.2mm;">
    <div class="col box" style="width:55%;">
      <div class="lbl">Airport of Departure (Addr. of First Carrier) and Requested Routing</div>
      <div class="data">{esc(d['airportOfDeparture'])}&nbsp;&nbsp;&nbsp;{esc(d['requestedRouting'])}</div>
    </div>
    <div class="col box" style="width:22%; border-left:none;">
      <div class="lbl">Reference Number</div>
      <div class="data">{esc(d['referenceNumber'])}</div>
    </div>
    <div class="col box" style="width:23%; border-left:none;">
      <div class="lbl">Optional Shipping Information</div>
      <div class="data wrap" style="white-space:normal;">{esc(d['optionalShippingInfo'])}</div>
    </div>
  </div>

  <!-- ============ ROW 6 : Routing and Destination / Currency / Declared values ============ -->
  <div class="row" style="height:15.5mm;">
    <div class="row" style="width:55%; height:100%;">
      <div class="col box" style="width:11%; border-right:none;">
        <div class="rlabel">To</div><div class="rval">{esc(d['routing']['to1'])}</div>
      </div>
      <div class="col box" style="width:22%;">
        <div class="rlabel">By First Carrier</div><div class="rval">{esc(d['routing']['by1'])}</div>
      </div>
      <div class="col" style="width:67%;">
        <div class="box" style="height:100%; display:flex;">
          <div style="flex:1; display:flex; flex-direction:column; border-right:1px solid #000;">
            <div class="lbl" style="border-bottom:1px solid #000;">Routing and Destination</div>
            <div style="flex:1; display:flex;">
              <div style="flex:1; border-right:1px solid #000;">
                <div class="rlabel" style="border-bottom:none;">To</div><div class="rval">{esc(d['routing']['to2'])}</div>
              </div>
              <div style="flex:1;">
                <div class="rlabel" style="border-bottom:none;">By</div><div class="rval">{esc(d['routing']['by2'])}</div>
              </div>
            </div>
          </div>
          <div style="flex:1; display:flex; flex-direction:column;">
            <div class="lbl" style="border-bottom:1px solid #000; visibility:hidden;">.</div>
            <div style="flex:1; display:flex;">
              <div style="flex:1; border-right:1px solid #000;">
                <div class="rlabel" style="border-bottom:none;">To</div><div class="rval">{esc(d['routing']['to3'])}</div>
              </div>
              <div style="flex:1;">
                <div class="rlabel" style="border-bottom:none;">By</div><div class="rval">{esc(d['routing']['by3'])}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="row" style="width:45%; height:100%;">
      <div class="col" style="width:20%; display:flex; flex-direction:column;">
        <div class="box" style="flex:1; border-bottom:none;">
          <div class="rlabel">Currency</div><div class="rval">{esc(d['currency'])}</div>
        </div>
        <div class="box" style="flex:1;">
          <div class="rlabel">CHGS<br>Code</div><div class="rval">{esc(d['chgsCode'])}</div>
        </div>
      </div>
      <div class="col" style="width:14%; border-left:none;">
        <div class="box" style="height:100%; display:flex;">
          <div style="flex:1; border-right:1px solid #000;">
            <div class="lbl" style="text-align:center;">WT/VAL</div>
            {ppd_collay(d['wtval'])}
          </div>
        </div>
      </div>
      <div class="col" style="width:14%; border-left:none;">
        <div class="box" style="height:100%; display:flex;">
          <div style="flex:1; border-right:1px solid #000;">
            <div class="lbl" style="text-align:center;">Other</div>
            {ppd_collay(d['other'])}
          </div>
        </div>
      </div>
      <div class="col box" style="width:36%; border-left:none;">
        <div class="lbl">Declared Value for Carriage</div>
        <div class="data">{esc(d['declaredValueCarriage'])}</div>
      </div>
      <div class="col box" style="width:16%; border-left:none;">
        <div class="lbl">Declared Value for Customs</div>
        <div class="data">{esc(d['declaredValueCustoms'])}</div>
      </div>
    </div>
  </div>

  <!-- ============ ROW 7 : Destination / Flights / Insurance ============ -->
  <div class="row" style="height:11mm;">
    <div class="col box" style="width:17%;">
      <div class="lbl">Airport of Destination</div>
      <div class="data">{esc(d['airportOfDestination'])}</div>
    </div>
    <div class="col box" style="width:13%; border-left:none;">
      <div class="lbl">Flight/Date</div>
      <div class="data">{esc(d['flightDate1'])}</div>
    </div>
    <div class="col box" style="width:10%; border-left:none;">
      <div class="lbl" style="text-align:center;">For Carrier<br>Use Only</div>
    </div>
    <div class="col box" style="width:13%; border-left:none;">
      <div class="lbl">Flight/Date</div>
      <div class="data">{esc(d['flightDate2'])}</div>
    </div>
    <div class="col box" style="width:13%; border-left:none;">
      <div class="lbl">Amount of<br>Insurance</div>
      <div class="data">{esc(d['amountOfInsurance'])}</div>
    </div>
    <div class="col box" style="width:34%; border-left:none;">
      <div class="cond" style="font-size:5.2px;">{ins_text}</div>
    </div>
  </div>

  <!-- ============ ROW 8 : Handling information / SCI ============ -->
  <div class="row" style="height:16mm; margin-top:1.2mm;">
    <div class="col box" style="width:75%;">
      <div class="lbl">Handling information</div>
      {mono_multiline(d['handlingInformation'], 'data wrap')}
      <div class="cond tiny" style="position:absolute; left:0; right:0; bottom:0;">{usa_text}</div>
    </div>
    <div class="col" style="width:25%; border:none;">
      <div class="box" style="height:7mm; display:flex;">
        <div style="flex:1;"><div class="lbl">SCI</div></div>
        <div style="flex:2; border-left:1px solid #000;"></div>
      </div>
    </div>
  </div>

  <!-- ============ ROW 9 : Rating strip ============ -->
  <div class="row" style="flex:1 1 auto; min-height:56mm;">
    <div class="col box rl" style="width:9%; border-right:none;">
      <div class="rlabel">No. of<br>Pieces<br>RCP</div>
      <div class="fill data">{esc(r['pieces'])}</div>
    </div>
    <div class="col box rl" style="width:11%; border-right:none;">
      <div class="rlabel">Gross<br>Weight</div>
      <div class="fill data">{esc(r['gross'])}</div>
    </div>
    <div class="col box" style="width:5.5%;">
      <div class="unitstack">
        <div class="kgcircle">{'KG' if r['unit']=='K' else ''}</div>
        <div class="lb">LB</div>
      </div>
    </div>
    <div class="col box rl" style="width:10%; border-right:none;">
      <div class="rlabel">Rate<br>Class</div>
      <div class="fill data" style="flex:1;">{esc(r['rateClass'])}</div>
      <div style="border-top:1px solid #000;">
        <div class="lbl" style="text-align:center;">Commodity<br>Item No.</div>
        <div class="data" style="text-align:center; padding-bottom:2px;">{esc(r['commodityItemNo'])}</div>
      </div>
    </div>
    <div class="col box rl" style="width:11%; border-right:none;">
      <div class="rlabel">Chargeable<br>Weight</div>
      <div class="fill data">{esc(r['chargeable'])}</div>
    </div>
    <div class="col box rl" style="width:11.5%; border-right:none;">
      <div class="rlabel">Rate<br>Charge</div>
      <div class="fill data">{esc(r['rate'])}</div>
    </div>
    <div class="col box rl" style="width:13%; border-right:none;">
      <div class="rlabel">Total</div>
      <div class="fill data">{esc(r['total'])}</div>
    </div>
    <div class="col box rl nature" style="width:29%;">
      <div class="rlabel">Nature and Quantity of Goods<br>(incl. Dimensions or Volume)</div>
      <div class="fill data">{esc(r['natureAndQuantity']).replace(chr(10), '<br>')}</div>
    </div>
  </div>

  <!-- ============ ROW 10 : Charges ============ -->
  <div class="row" style="height:64mm; margin-top:1.2mm;">
    <!-- left: prepaid/collect stack -->
    <div class="col" style="width:40%; display:flex; flex-direction:column;">
      <div class="chg-row" style="height:5mm;">
        <div class="col box chg-lbl" style="width:34%; border-right:none; justify-content:center;">Prepaid</div>
        <div class="col box chg-lbl" style="width:32%; border-right:none;">Weight Charge</div>
        <div class="col box chg-lbl" style="width:34%;">Collect</div>
      </div>
      <div class="chg-row" style="height:8mm;">
        <div class="col box chg-val" style="width:34%; border-right:none;">{esc(d['charges']['prepaid']['weightCharge'])}</div>
        <div class="col box" style="width:32%; border-right:none;"><div class="chg-lbl">Weight Charge</div></div>
        <div class="col box chg-val" style="width:34%;">{esc(d['charges']['collect']['weightCharge'])}</div>
      </div>
      <div class="chg-row" style="height:8mm;">
        <div class="col box chg-val" style="width:34%; border-right:none;">{esc(d['charges']['prepaid']['valuationCharge'])}</div>
        <div class="col box" style="width:32%; border-right:none;"><div class="chg-lbl">Valuation Charge</div></div>
        <div class="col box chg-val" style="width:34%;">{esc(d['charges']['collect']['valuationCharge'])}</div>
      </div>
      <div class="chg-row" style="height:8mm;">
        <div class="col box chg-val" style="width:34%; border-right:none;">{esc(d['charges']['prepaid']['tax'])}</div>
        <div class="col box" style="width:32%; border-right:none;"><div class="chg-lbl">Tax</div></div>
        <div class="col box chg-val" style="width:34%;">{esc(d['charges']['collect']['tax'])}</div>
      </div>
      <div class="chg-row" style="height:8mm;">
        <div class="col box chg-val" style="width:34%; border-right:none;">{esc(d['charges']['prepaid']['totalOtherDueAgent'])}</div>
        <div class="col box" style="width:32%; border-right:none;"><div class="chg-lbl" style="font-size:5.4px;">Total Other Charges Due Agent</div></div>
        <div class="col box chg-val" style="width:34%;">{esc(d['charges']['collect']['totalOtherDueAgent'])}</div>
      </div>
      <div class="chg-row" style="height:8mm;">
        <div class="col box chg-val" style="width:34%; border-right:none;">{esc(d['charges']['prepaid']['totalOtherDueCarrier'])}</div>
        <div class="col box" style="width:32%; border-right:none;"><div class="chg-lbl" style="font-size:5.4px;">Total Other Charges Due Carrier</div></div>
        <div class="col box chg-val" style="width:34%;">{esc(d['charges']['collect']['totalOtherDueCarrier'])}</div>
      </div>
      <div class="chg-row" style="height:8.5mm;">
        <div class="col box chg-val" style="width:50%; border-right:none;">
          <div class="chg-lbl" style="font-size:6.2px;">Total Prepaid</div>
          <div style="margin-left:auto;">{esc(d['charges']['prepaid']['total'])}</div>
        </div>
        <div class="col box chg-val" style="width:50%;">
          <div class="chg-lbl" style="font-size:6.2px;">Total Collect</div>
          <div style="margin-left:auto;">{esc(d['charges']['collect']['total'])}</div>
        </div>
      </div>
      <div class="chg-row" style="flex:1;">
        <div class="col box" style="width:50%; border-right:none;">
          <div class="lbl">Currency Conversion Rates</div>
          <div class="data">{esc(d['currencyConversion'])}</div>
        </div>
        <div class="col box" style="width:50%;">
          <div class="lbl">CC Charges in Dest. Currency</div>
          <div class="data">{esc(d['ccChargesDestCurrency'])}</div>
        </div>
      </div>
    </div>
    <!-- right: other charges + certifications -->
    <div class="col" style="width:60%; display:flex; flex-direction:column;">
      <div class="box" style="height:17mm; border-bottom:none;">
        <div class="lbl">Other Charges</div>
        <div class="data">{'<br>'.join(esc(f"{o['code']}   {o['amount']}") for o in d['otherCharges'])}</div>
      </div>
      <div class="box" style="flex:1;">
        <div class="cond" style="font-size:6px;">{cert_text}</div>
        <div class="dotline" style="margin-top:9mm;"></div>
        <div class="siglbl">Signature of Shipper or his Agent</div>
        <div style="display:flex; margin-top:8mm; border-top:1px solid #000; height:9.5mm;">
          <div style="flex:1.2; border-right:1px solid #000; padding:2px 3px;">
            <div style="font-size:6.2px;">Executed on (date)&nbsp;&nbsp;<b>{esc(d['executedOn'])}</b></div>
          </div>
          <div style="flex:1.2; border-right:1px solid #000; padding:2px 3px;">
            <div style="font-size:6.2px;">at (place)&nbsp;&nbsp;<b>{esc(d['executedAt'])}</b></div>
          </div>
          <div style="flex:2; padding:2px 3px;">
            <div class="dotline" style="margin-top:6mm;"></div>
            <div class="siglbl">Signature of issuing Carrier or its Agent</div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- ============ ROW 11 : Carrier use at destination ============ -->
  <div class="row" style="height:10mm; margin-top:1.2mm;">
    <div class="col box" style="width:22%; display:flex; flex-direction:column;">
      <div class="lbl" style="text-align:center;">For Carrier's Use only<br>at Destination</div>
    </div>
    <div class="col box" style="width:38%; border-left:none;">
      <div class="lbl">Charges at Destination</div>
      <div class="data">{esc(d['chargesAtDestination'])}</div>
    </div>
    <div class="col box" style="width:40%; border-left:none;">
      <div class="lbl">Total Collect Charges</div>
      <div class="data">{esc(d['totalCollectCharges'])}</div>
    </div>
  </div>

</div>
</div>
</body>
</html>"""


def main():
    html = build_html(DATA)
    out_html = "/home/z/my-project/download/awb_print_template.html"
    out_json = "/home/z/my-project/download/awb_sample_data.json"
    with open(out_html, "w") as f:
        f.write(html)
    with open(out_json, "w") as f:
        json.dump(DATA, f, indent=2)
    print("AWB number :", DATA["awbNumber"], "(214 + serial 4917385 + check", mod7_check(4917385), ")")
    print("WROTE:", out_html)
    print("WROTE:", out_json)


if __name__ == "__main__":
    main()
