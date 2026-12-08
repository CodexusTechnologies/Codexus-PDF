import os
os.chdir(os.path.dirname(os.path.abspath(__file__))); os.makedirs('samples',exist_ok=True)
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor, white
W,H=A4
brand=HexColor('#d93a52'); ink=HexColor('#1b1d2e'); grey=HexColor('#6b6f85'); light=HexColor('#eef0f5')
def report(path, pages=6):
    c=canvas.Canvas(path,pagesize=A4); c.setTitle('Lumen Freight Annual Report 2026'); c.setAuthor('Lumen Freight')
    titles=['Annual Report 2026','Letter from the CEO','Financial Highlights','Operations Review','Sustainability','Outlook 2027','Appendix','Contacts']
    for i in range(pages):
        c.setFillColor(brand); c.rect(0,H-90,W,90,fill=1,stroke=0)
        c.setFillColor(white); c.setFont('Helvetica-Bold',22); c.drawString(48,H-55,'Lumen Freight')
        c.setFont('Helvetica',11); c.drawRightString(W-48,H-55,f'{titles[i%len(titles)]}')
        c.setFillColor(ink); c.setFont('Helvetica-Bold',26); c.drawString(48,H-150,titles[i%len(titles)])
        c.setFont('Helvetica',11); c.setFillColor(grey)
        y=H-185
        para=('Lumen Freight delivered its strongest year to date, expanding into eleven new regions while reducing '
              'delivery times by nineteen percent. Our teams invested in cleaner fleets, smarter routing and a '
              'customer experience that earned record satisfaction scores across every market we serve.')
        import textwrap
        for k in range(3):
            for line in textwrap.wrap(para,92):
                c.drawString(48,y,line); y-=16
            y-=10
        # bar chart
        c.setFillColor(light); c.roundRect(48,y-230,W-96,220,10,fill=1,stroke=0)
        c.setFillColor(ink); c.setFont('Helvetica-Bold',12); c.drawString(66,y-36,'Revenue by quarter (USD millions)')
        vals=[42,55,61,78] if i%2==0 else [18,26,31,44]
        for j,v in enumerate(vals):
            x=90+j*110; c.setFillColor(brand if j==3 else HexColor('#f2a3ae')); c.roundRect(x,y-200,60,v*1.9,4,fill=1,stroke=0)
            c.setFillColor(grey); c.setFont('Helvetica',10); c.drawCentredString(x+30,y-215,f'Q{j+1}'); c.drawCentredString(x+30,y-195+v*1.9,str(v))
        y-=260
        c.setFillColor(grey); c.setFont('Helvetica',11)
        for line in textwrap.wrap(para,92)[:4]:
            c.drawString(48,y,line); y-=16
        c.setFont('Helvetica',9); c.drawCentredString(W/2,30,f'Lumen Freight  |  Confidential')
        c.showPage()
    c.save()
report('samples/annual-report.pdf',6)
report('samples/q3-summary.pdf',3)
# a form
from reportlab.lib.colors import black
c=canvas.Canvas('samples/application-form.pdf',pagesize=A4); c.setTitle('Membership Application')
c.setFillColor(brand); c.rect(0,H-80,W,80,fill=1,stroke=0); c.setFillColor(white); c.setFont('Helvetica-Bold',20); c.drawString(48,H-50,'Membership Application')
f=c.acroForm; c.setFillColor(ink); c.setFont('Helvetica',11)
y=H-130
for name,label in [('full_name','Full name'),('email','Email address'),('company','Company'),('phone','Phone number')]:
    c.drawString(48,y,label); f.textfield(name=name,x=180,y=y-6,width=320,height=22,borderColor=HexColor('#c8cbd6'),fillColor=HexColor('#f6f7fb'),textColor=black,forceBorder=True); y-=46
c.drawString(48,y,'Plan'); f.choice(name='plan',value='Business',options=['Starter','Business','Enterprise'],x=180,y=y-6,width=200,height=22); y-=46
c.drawString(48,y,'I agree to the terms'); f.checkbox(name='agree',x=180,y=y-6,size=18); y-=46
c.save()
print('ok')

# Image heavy catalog used by the compression and PDF to Word tests
from PIL import Image as _I, ImageDraw as _D, ImageFilter as _F
import random
random.seed(3)
c = canvas.Canvas('samples/product-catalog.pdf', pagesize=A4)
for i in range(4):
    im = _I.new('RGB', (2400, 1600)); d = _D.Draw(im)
    for k in range(60):
        x, y = random.randint(-200, 2400), random.randint(-200, 1600); r = random.randint(80, 500)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(random.randint(120, 255), random.randint(60, 200), random.randint(80, 220)))
    im = im.filter(_F.GaussianBlur(6)); px = im.load()
    for _ in range(400000):
        x, y = random.randrange(2400), random.randrange(1600); p = px[x, y]; n = random.randint(-25, 25)
        px[x, y] = tuple(max(0, min(255, v + n)) for v in p)
    im.save(f'samples/cat{i}.png')
    c.setFont('Helvetica-Bold', 24); c.drawString(48, H - 70, f'Lumen Freight Catalog  |  Collection {i + 1}')
    c.drawImage(f'samples/cat{i}.png', 48, H - 500, W - 96, (W - 96) * 2 / 3)
    c.setFont('Helvetica', 11); c.drawString(48, H - 530, 'High resolution photography for print and digital campaigns.')
    c.showPage()
c.save()
print('catalog ok')
