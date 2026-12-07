"""Print/document engine: AWB (IATA 600a 12-box layout), Cargo Manifest,
NOTOC, CASS invoice — rendered as printable A4 HTML."""
import html as _html


def _e(v):
    """FIX A2 (CWE-79): every dynamic value is HTML-escaped, so free-text
    fields (shipper/consignee names, descriptions) can never inject markup."""
    return _html.escape(str(v if v is not None else ""), quote=True)


_CSS = """
<style>
 @page { size: A4; margin: 12mm; }
 body { font-family: 'Segoe UI', Arial, sans-serif; color:#111; background:#fff; }
 .doc { width: 100%; }
 h1 { font-size: 20px; margin: 0 0 4px; }
 h2 { font-size: 16px; margin: 0; }
 .meta { color:#444; font-size:12px; margin-bottom:8px; }
 table { border-collapse: collapse; width: 100%; font-size: 12px; }
 td, th { border: 1px solid #333; padding: 4px 6px; text-align: left; vertical-align: top; }
 .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0; }
 .box { border: 1px solid #333; padding: 4px 6px; min-height: 34px; font-size: 12px; }
 .box b.num { color:#b00; margin-right:6px; }
 .boxhead { font-size: 10px; color:#333; text-transform: uppercase; letter-spacing:.4px; }
 .val { font-size: 13px; }
 .lbl { font-size: 9px; color:#555; }
 .actions { margin-top: 10px; font-size: 11px; color:#555; }
 @media print { .actions { display:none } }
</style>
"""


def awb_html(awb: dict, lines: list, routing: list) -> str:
    rt = "".join(
        f"<tr><td>{_e(r['seq'])}</td><td>{_e(r['to_airport'])}</td><td>{_e(r['by_carrier'])}</td></tr>"
        for r in routing
    ) or "<tr><td colspan='3'>-</td></tr>"
    ln = "".join(
        "<tr>"
        f"<td>{_e(l['pieces'])}</td>"
        f"<td>{_e(l.get('weight_code', 'K'))}</td>"
        f"<td>{_e(l['gross_weight'])}</td>"
        f"<td>{_e(l.get('hs_code') or '-')}</td>"
        f"<td>{_e(l['description'])}</td>"
        "</tr>"
        for l in lines
    )
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>AWB {_e(awb['awb_no'])}</title>{_CSS}</head>
<body><div class="doc">
<div class="meta"><b>ISSUING CARRIER: {_e(awb.get('carrier_code','EK'))}</b> |
 AWB No: <b>{_e(awb['awb_no'])}</b> | Status: {_e(awb.get('status',''))} | Printed for AirCargo One SaaS</div>
<div class="grid">
  <div class="box"><span class="boxhead">1 Airport of Departure</span><div class="val">{_e(awb['origin'])}</div></div>
  <div class="box"><span class="boxhead">1A IATA Airline Code</span><div class="val">{_e(awb['prefix'])}</div></div>
  <div class="box"><span class="boxhead">2 Shipper's Name and Address</span><div class="val">{_e(awb['shipper_name'])}<br>{_e(awb['shipper_address'])}</div></div>
  <div class="box"><span class="boxhead">4 Consignee's Name and Address</span><div class="val">{_e(awb['consignee_name'])}<br>{_e(awb['consignee_address'])} {_e(awb.get('consignee_country') or '')} {_e(awb.get('consignee_phone') or '')}</div></div>
  <div class="box"><span class="boxhead">6 Agent's Name and City</span><div class="val">{_e(awb.get('agent_name') or '-')} {_e(awb.get('agent_city') or '')}</div></div>
  <div class="box"><span class="boxhead">7/8 Agent IATA Code / Account</span><div class="val">{_e(awb.get('agent_iata_code') or '-')} / {_e(awb.get('agent_account') or '-')}</div></div>
  <div class="box"><span class="boxhead">9 Routing and Destination (requested)</span><div class="val">{_e(awb.get('requested_routing') or '-')}</div><table><tr><th>Seq</th><th>To</th><th>By</th></tr>{rt}</table></div>
  <div class="box"><span class="boxhead">10 Accounting Information</span><div class="val">{_e(awb.get('accounting_information') or 'FREE OF CHARGE' if not awb.get('accounting_information') else awb.get('accounting_information'))}</div></div>
  <div class="box"><span class="boxhead">11 Currency</span><div class="val">{_e(awb.get('currency','USD'))}</div></div>
  <div class="box"><span class="boxhead">12/13 Charges Code / WT VAL</span><div class="val">{_e(awb.get('charges_code') or '-')} | {_e(awb.get('wt_val','PP'))}</div></div>
  <div class="box"><span class="boxhead">14 Declared Value for Carriage</span><div class="val">{_e(awb.get('declared_value_carriage') or 'NVD')}</div></div>
  <div class="box"><span class="boxhead">15 Declared Value for Customs</span><div class="val">{_e(awb.get('declared_value_customs') or 'NVD')}</div></div>
  <div class="box"><span class="boxhead">16 Other Charges (PP / CC)</span><div class="val">PP: {_e(awb.get('other_charges_pp') or '-')} | CC: {_e(awb.get('other_charges_cc') or '-')}</div></div>
  <div class="box"><span class="boxhead">17/18 Charges Summary</span><div class="val">Weight/Val: {_e(awb.get('wt_val','PP'))} — Total: {_e(awb.get('total_amount', 0))} {_e(awb.get('currency','USD'))}</div></div>
</div>
<div class="box" style="margin-top:6px"><span class="boxhead">22 Nature and Quantity of Goods</span>
<table><tr><th>Pieces</th><th>WCode</th><th>Gross Wt</th><th>HS Code</th><th>Description</th></tr>{ln}</table></div>
<div class="box" style="margin-top:6px"><span class="boxhead">26 Handling Information</span><div class="val">{_e(awb.get('handling_information') or '-')}</div></div>
<div class="box" style="margin-top:6px"><span class="boxhead">30 Execution Date / Signature</span><div class="val">{_e(awb.get('execution_date') or '')} — Issued by: {_e(awb.get('issued_by',''))} at {_e(awb.get('station',''))}</div></div>
<div class="actions">Use browser print (Ctrl+P) to export this document to PDF.</div>
</div></body></html>"""


def manifest_html(flight_label: str, origin: str, destination: str, rows: list) -> str:
    body = "".join(
        "<tr>"
        f"<td>{_e(r['awb_no'])}</td>"
        f"<td>{_e(r['origin'])}</td>"
        f"<td>{_e(r['destination'])}</td>"
        f"<td>{_e(r['pieces'])}</td>"
        f"<td>{_e(r['weight'])}</td>"
        f"<td>{_e(r.get('description', ''))}</td>"
        "</tr>"
        for r in rows
    ) or "<tr><td colspan='6'>NO BOOKINGS</td></tr>"
    tot_p = sum(int(r["pieces"]) for r in rows)
    tot_w = sum(float(r["weight"]) for r in rows)
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>Manifest {flight_label}</title>{_CSS}</head>
<body><div class="doc">
<h1>Cargo Manifest — {flight_label}</h1>
<div class="meta">{origin} &rarr; {destination} | Generated by AirCargo One SaaS</div>
<table><tr><th>AWB No</th><th>Origin</th><th>Destination</th><th>Pieces</th><th>Weight (kg)</th><th>Description</th></tr>{body}
<tr><th colspan="3">TOTAL</th><th>{tot_p}</th><th>{round(tot_w, 1)}</th><th></th></tr></table>
<div class="actions">Use browser print (Ctrl+P) to export this document to PDF.</div>
</div></body></html>"""


def notoc_html(flight_label: str, origin: str, destination: str, entries: list) -> str:
    ordered = sorted(entries, key=lambda e: float(e["hazard_class"]))
    body = "".join(
        "<tr>"
        f"<td>{_e(e['uld_tag'])}</td>"
        f"<td>{_e(e['un_no'])}</td>"
        f"<td>{_e(e['proper_shipping_name'])}</td>"
        f"<td>Class {_e(e['hazard_class'])}</td>"
        f"<td>{_e(e.get('packaging_group') or '-')}</td>"
        f"<td>{_e(e['quantity'])}</td>"
        f"<td>{_e(e.get('packing_instruction') or '-')}</td>"
        f"<td>{_e(e.get('attn') or '')}</td>"
        "</tr>"
        for e in ordered
    ) or "<tr><td colspan='8'>NO DANGEROUS GOODS</td></tr>"
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>NOTOC {flight_label}</title>{_CSS}</head>
<body><div class="doc">
<h1>NOTOC — Notification to Captain {flight_label}</h1>
<div class="meta">{origin} &rarr; {destination} | Dangerous Goods per IATA DGR</div>
<table><tr><th>ULD</th><th>UN No</th><th>Proper Shipping Name</th><th>Class</th><th>PG</th><th>Qty</th><th>Packing Inst</th><th>Handling</th></tr>{body}</table>
<div class="actions">Use browser print (Ctrl+P) to export this document to PDF.</div>
</div></body></html>"""


def cass_invoice_html(agent_name: str, cass_code: str, period: str, invoices: list) -> str:
    # CodeQL #20 fix: `period` comes straight from the query string and was
    # interpolated unescaped below; every other dynamic value passes _e().
    period = _e(str(period))
    body = "".join(
        f"<tr><td>{_e(i['awb_no'])}</td><td>{_e(i['weight'])}</td><td>{_e(i['amount'])}</td><td>{_e(i.get('charges', 'PP'))}</td></tr>"
        for i in invoices
    ) or "<tr><td colspan='4'>NO AWBS IN PERIOD</td></tr>"
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>CASS {agent_name} {period}</title>{_CSS}</head>
<body><div class="doc">
<h1>CASS Billing — {agent_name} ({cass_code})</h1>
<div class="meta">Period {period} | Generated by AirCargo One SaaS</div>
<table><tr><th>AWB No</th><th>Weight (kg)</th><th>Amount</th><th>Charges</th></tr>{body}</table>
<div class="actions">Use browser print (Ctrl+P) to export this document to PDF.</div>
</div></body></html>"""
