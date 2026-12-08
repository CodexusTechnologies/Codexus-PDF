import os
os.chdir(os.path.dirname(os.path.abspath(__file__))); os.makedirs('edge',exist_ok=True)
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from PIL import Image, ImageDraw
import subprocess
W,H=A4
# rotated pages
c=canvas.Canvas('edge/rotated.pdf',pagesize=A4)
for i,rot in enumerate([0,90,180,270]):
    c.setPageRotation(rot); c.setFont('Helvetica',20); c.drawString(72,H-100,f'Rotated page {rot} TOPLEFT'); c.showPage()
c.save()
# offset mediabox + cropbox
c=canvas.Canvas('edge/offset_raw.pdf',pagesize=A4); c.setFont('Helvetica',18)
for i in range(2): c.drawString(150,700,f'Offset page {i+1} MARKER'); c.showPage()
c.save()
subprocess.run(['python3','-c','''
import pypdf
r=pypdf.PdfReader("edge/offset_raw.pdf"); w=pypdf.PdfWriter()
for p in r.pages:
    p.mediabox.lower_left=(100,100); p.mediabox.upper_right=(595,842)
    p.cropbox.lower_left=(120,150); p.cropbox.upper_right=(560,800)
    w.add_page(p)
w.write("edge/offset.pdf")'''],check=True)
# bookmarks, links, form
c=canvas.Canvas('edge/structured.pdf',pagesize=A4)
for i in range(3):
    c.bookmarkPage(f'p{i}'); c.addOutlineEntry(f'Chapter {i+1}',f'p{i}',level=0)
    c.setFont('Helvetica',20); c.drawString(72,H-100,f'Chapter {i+1} body')
    c.linkURL('https://codexus.tech',(72,H-140,300,H-110)); c.drawString(72,H-130,'link here')
    if i==0:
        c.acroForm.textfield(name='name',x=72,y=500,width=200,height=20)
    c.showPage()
c.showOutline(); c.save()
# EXIF rotated photo: pixel data landscape 400x200 with arrow pointing up after rotation
im=Image.new('RGB',(400,200),'white'); d=ImageDraw.Draw(im); d.rectangle([0,0,60,200],fill='red')  # red on left in raw
ex=im.getexif(); ex[0x0112]=6  # rotate 90 CW on display -> red at top
im.save('edge/photo_exif6.jpg',exif=ex)
# 120 page doc
c=canvas.Canvas('edge/long.pdf',pagesize=A4)
for i in range(120): c.drawString(72,H-72,f'Long page {i+1}'); c.showPage()
c.save()
# scanned image-only page
im=Image.new('L',(1240,1754),255); d=ImageDraw.Draw(im)
from PIL import ImageFont
f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',40)
for k,line in enumerate(['Invoice number 48213','Customer: Lumen Freight','Total amount due: 1,250.00 USD','Thank you for your business']):
    d.text((120,200+k*90),line,fill=0,font=f)
im.save('/tmp/scan.png')
c=canvas.Canvas('edge/scanned.pdf',pagesize=A4); c.drawImage('/tmp/scan.png',0,0,W,H); c.showPage(); c.save()
print('ok')
# Files used by the browser test that need command line tools
subprocess.run(['qpdf','--encrypt','user1','owner1','256','--','edge/structured.pdf','edge/encrypted_aes.pdf'],check=True)
subprocess.run(['qpdf','--encrypt','','owner1','256','--modify=none','--','samples/q3-summary.pdf','edge/restricted.pdf'],check=True)
subprocess.run('openssl req -x509 -newkey rsa:2048 -keyout edge/key.pem -out edge/cert.pem -days 365 -nodes -subj "/CN=Amara Perera/O=Lumen Freight/C=LK" && openssl pkcs12 -export -out edge/test.p12 -inkey edge/key.pem -in edge/cert.pem -passout pass:secret -certpbe AES-256-CBC -keypbe AES-256-CBC -macalg sha256',shell=True,check=True)
s=open('make_samples.py').read().replace("report('samples/annual-report.pdf',6)","report('edge/annual-report-v2.pdf',6)").replace("expanding into eleven new regions","expanding into fourteen new regions").replace("report('samples/q3-summary.pdf',3)","").split("# a form")[0]
exec(compile(s,'v2','exec'))
from reportlab.pdfgen import canvas as _c
c=_c.Canvas('edge/rotated2.pdf',pagesize=A4)
for rot in [0,90,180,270]:
    c.setPageRotation(rot); c.setFont('Helvetica',20); c.drawString(72,500,f'Rotated {rot}'); c.showPage()
c.save()
