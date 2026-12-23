"""Makes the invented bills the tests read: photos with tilt, shadow and grain, and a PDF.

Needs: pip install pillow numpy weasyprint
Every shop, product and number here is made up.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from weasyprint import HTML

OUT = Path(__file__).resolve().parent.parent / "test" / "bills"
OUT.mkdir(parents=True, exist_ok=True)
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO = "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf"
MONOB = "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf"


def page(w, h, rows, rules=()):
    img = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(img)
    for x, y, text, font, size, anchor in rows:
        d.text((x, y), text, font=ImageFont.truetype(font, size), fill=(35, 35, 40), anchor=anchor)
    for x1, y1, x2, y2 in rules:
        d.line((x1, y1, x2, y2), fill=(60, 60, 60), width=3)
    return img


def photo(paper, name, size, tilt):
    """Brown table, tilted paper, a shadow across it, sensor grain and JPEG compression."""
    w, h = size
    s = min(w * 0.9 / paper.width, h * 0.92 / paper.height)
    paper = paper.resize((round(paper.width * s), round(paper.height * s)), Image.LANCZOS).convert("RGBA")
    paper = paper.rotate(tilt, expand=True, resample=Image.BICUBIC)
    scene = Image.new("RGBA", size, (109, 81, 56, 255))
    scene.alpha_composite(paper, ((w - paper.width) // 2, (h - paper.height) // 2))
    a = np.asarray(scene.convert("RGB").filter(ImageFilter.GaussianBlur(0.9))).astype(float)
    yy, xx = np.mgrid[0:h, 0:w]
    light = 1.0 - 0.45 * np.clip((xx / w + yy / h) / 2, 0, 1) ** 1.5
    a = a * light[..., None] * np.array([1.0, 0.97, 0.9])
    a += np.random.default_rng(7).normal(0, 7, a.shape)
    Image.fromarray(a.clip(0, 255).astype("uint8")).save(OUT / name, quality=80)


T = "la"
gst = page(1500, 1500, [
    (750, 40, "TAX INVOICE", BOLD, 30, "ma"),
    (70, 100, "Lakshmi Sample Electronics", BOLD, 48, T),
    (70, 170, "12 Example Street, Chennai 600001", SANS, 28, T),
    (70, 212, "GSTIN: 33ABCDE1234F1Z5   Ph: 044 0000 0000", SANS, 28, T),
    (70, 290, "Invoice No: LSE/26-27/0418", SANS, 28, T),
    (850, 290, "Invoice Date: 05/03/2026", SANS, 28, T),
    (90, 385, "S.No", BOLD, 26, T), (200, 385, "Description", BOLD, 26, T), (780, 385, "HSN", BOLD, 26, T),
    (920, 385, "Qty", BOLD, 26, T), (1190, 385, "Rate", BOLD, 26, "ra"), (1410, 385, "Amount", BOLD, 26, "ra"),
    (90, 455, "1", SANS, 26, T), (200, 455, "Tarang 32 inch LED Television", SANS, 26, T), (780, 455, "8528", SANS, 26, T),
    (920, 455, "1", SANS, 26, T), (1190, 455, "11,016.10", SANS, 26, "ra"), (1410, 455, "11,016.10", SANS, 26, "ra"),
    (70, 570, "Serial No: TRG32-5589104", SANS, 28, T),
    (1410, 650, "CGST 9%:  991.45", SANS, 28, "ra"), (1410, 695, "SGST 9%:  991.45", SANS, 28, "ra"),
    (1410, 755, "Grand Total: ₹12,999.00", BOLD, 34, "ra"),
    (70, 850, "Amount in words: Rupees Twelve Thousand Nine Hundred Ninety Nine Only", SANS, 28, T),
    (70, 930, "Warranty: 2 years from the date of purchase.", SANS, 28, T),
    (70, 975, "Service: care@tarang.example", SANS, 28, T),
], [(70, 365, 1430, 365), (70, 430, 1430, 430), (70, 510, 1430, 510)])
photo(gst, "photo-gst-invoice.jpg", (3000, 3000), 1.6)

thermal = page(620, 900, [
    (310, 40, "DEMO MOBILE WORLD", MONOB, 38, "ma"), (310, 92, "88 Sample Nagar, Nellore", MONO, 26, "ma"),
    (40, 170, "Bill No: 77120", MONO, 27, T), (40, 210, "Date: 14-08-26 18:42", MONO, 27, T),
    (40, 290, "Item", MONOB, 27, T), (400, 290, "Qty", MONOB, 27, T), (580, 290, "Amount", MONOB, 27, "ra"),
    (40, 335, "Boltline Earbuds Neo", MONO, 27, T), (415, 335, "1", MONO, 27, T), (580, 335, "1799.00", MONO, 27, "ra"),
    (40, 420, "TOTAL", MONOB, 32, T), (580, 420, "Rs. 1799.00", MONOB, 32, "ra"),
    (40, 510, "S/N: BLN-4471902", MONO, 27, T), (40, 550, "6 months warranty", MONO, 27, T),
    (310, 640, "No refund. Thank you!", MONO, 26, "ma"),
], [(30, 150, 590, 150), (30, 265, 590, 265), (30, 395, 590, 395), (30, 480, 590, 480)])
photo(thermal, "photo-thermal-receipt.jpg", (2250, 3000), -1.8)

grad = np.linspace(0, 1, 1200)[:, None, None] * np.array([60, 90, 110]) + np.array([90, 110, 100])
Image.fromarray(np.broadcast_to(grad, (1200, 1600, 3)).astype("uint8")).save(OUT / "photo-not-a-bill.jpg", quality=80)

HTML(string="""<style>@page{size:A4;margin:14mm}body{font:12px 'Liberation Sans'}table{width:100%;border-collapse:collapse;margin:14px 0}
td,th{border:1px solid #888;padding:6px;text-align:left}.two td{border:0;vertical-align:top;width:50%}</style>
<table class=two><tr><td><b style="font-size:20px">examplecart</b></td><td><b>Tax Invoice/Bill of Supply/Cash Memo</b><br>(Original for Recipient)</td></tr>
<tr><td><b>Sold By :</b><br>Placeholder Retail Pvt Ltd<br>Plot 4, Test Park, Bengaluru, 560000</td><td><b>Billing Address :</b><br>A Sample Person<br>Chennai, 600001</td></tr>
<tr><td>Order Number: 000-1234567-7654321<br>Order Date: 09.10.2026</td><td>Invoice Number : BLR7-448812<br>Invoice Date : 10.10.2026</td></tr></table>
<table><tr><th>Sl. No</th><th>Description</th><th>Unit Price</th><th>Qty</th><th>Net Amount</th><th>Total Amount</th></tr>
<tr><td>1</td><td>Kaveri 750W Mixer Grinder, Blue</td><td>₹3,296.61</td><td>1</td><td>₹3,296.61</td><td>₹3,890.00</td></tr>
<tr><td colspan=5>TOTAL:</td><td>₹3,890.00</td></tr></table>
<p>Amount in Words: <b>Three Thousand Eight Hundred Ninety only</b></p>""").write_pdf(OUT / "online-invoice.pdf")
print("Test bills are in", OUT)
