import asyncio, subprocess, zipfile, re, os, json, sys
from playwright.async_api import async_playwright
import pypdf
HERE=os.path.dirname(os.path.abspath(__file__))
S=os.path.join(HERE,'samples/'); E=os.path.join(HERE,'edge/'); O=os.path.join(HERE,'out/'); URL='http://localhost:4173/'
os.makedirs(O, exist_ok=True)
results=[]
def ok(name, cond, detail=''):
    results.append((name, bool(cond), detail)); print(('PASS ' if cond else 'FAIL ')+name+(' | '+str(detail) if detail else ''), flush=True)
def txt(p): return subprocess.run(['pdftotext',p,'-'],capture_output=True,text=True).stdout
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch()
        ctx=await b.new_context(viewport={'width':1366,'height':900},accept_downloads=True)
        page=await ctx.new_page()
        errs=[]; page.on('pageerror',lambda e: errs.append(str(e)))
        async def open_tool(tool, files):
            await page.evaluate("document.querySelectorAll('.toast').forEach(t=>t.remove())")
            await page.goto(URL+'#/'); await page.goto(URL+'#/'+tool); await page.set_input_files('input[type=file] >> nth=0', files)
        async def go(timeout=120000):
            await page.click('.actions .btn-primary'); 
            await page.wait_for_selector('.result, .toast-error', timeout=timeout)
            if await page.locator('.toast-error').count(): return await page.locator('.toast-error').first.inner_text()
            return None
        async def save(idx=None, name=None):
            async with page.expect_download() as d:
                if idx is None: await page.click('.result-actions .btn-primary')
                else: await page.locator('.result-row .btn').nth(idx).click()
            dl=await d.value; path=O+(name or dl.suggested_filename); await dl.save_as(path); return path
        async def toast_err():
            return await page.locator('.toast-error').all_inner_texts()

        # 1 merge with bookmarks + fields
        await open_tool('merge',[E+'structured.pdf',S+'application-form.pdf']); await page.wait_for_selector('.sort-row >> nth=1')
        e=await go(); f=await save()
        r=pypdf.PdfReader(f); ok('merge', not e and len(r.pages)==4 and len(r.outline)>=2 and len(r.get_fields() or {})>=7, f'pages={len(r.pages)} outline={len(r.outline)} fields={len(r.get_fields() or {})}')
        # 2 split
        await open_tool('split',E+'structured.pdf'); e=await go(); ok('split', not e and 'files are ready' in await page.inner_text('.result-title'))
        # 3 organize with insert
        await open_tool('organize',S+'q3-summary.pdf'); await page.wait_for_selector('.page-card canvas')
        await page.locator('input[type=file]').nth(0).set_input_files(E+'structured.pdf') if False else None
        await page.locator('.tool-body input[type=file]').set_input_files(E+'structured.pdf'); await page.wait_for_timeout(1500)
        await page.click('.page-card >> nth=0 >> [title="Rotate right"]'); await page.click('text=Apply changes'); await page.wait_for_selector('.result'); f=await save()
        r=pypdf.PdfReader(f); ok('organize + insert', len(r.pages)==6 and r.pages[0].rotation==90, f'pages={len(r.pages)}')
        # 4 extract
        await open_tool('extract',S+'annual-report.pdf'); await page.fill('.panel input[type=text]','2, 4-5'); e=await go(); f=await save(); ok('extract', len(pypdf.PdfReader(f).pages)==3)
        # 5 rotate
        await open_tool('rotate',S+'q3-summary.pdf'); e=await go(); f=await save(); ok('rotate', all(pg.rotation==90 for pg in pypdf.PdfReader(f).pages))
        # 6 crop auto
        await open_tool('crop',E+'structured.pdf'); await page.wait_for_selector('.crop-box'); e=await go(); f=await save()
        cb=pypdf.PdfReader(f).pages[0].cropbox; ok('crop auto', float(cb.width)<595 and float(cb.height)<842, f'{float(cb.width):.0f}x{float(cb.height):.0f}')
        # 7 bookmarks
        await open_tool('bookmarks',S+'q3-summary.pdf'); await page.wait_for_selector('.bm-list'); await page.click('text=One per page'); e=await go(); f=await save()
        ok('bookmarks', len(pypdf.PdfReader(f).outline)==3)
        # 8 header footer bates
        await open_tool('header-footer',S+'q3-summary.pdf'); await page.click('.toggle:has-text("Bates numbering")'); e=await go(); f=await save(); t=txt(f)
        ok('header footer bates', 'CDX000003' in t and not e, re.findall(r'CDX\d+',t)[:3])
        # 9 watermark unicode
        await open_tool('watermark',S+'q3-summary.pdf'); await page.fill('.panel input[type=text]','රහස්‍ය CONFIDENTIAL'); e=await go(); f=await save(); ok('watermark unicode', not e and os.path.getsize(f)>0, e)
        # 10 page numbers
        await open_tool('page-numbers',E+'rotated2.pdf'); e=await go(); f=await save(); ok('page numbers', 'Page 4 of 4' in txt(f))
        # 11 fill forms unicode
        await open_tool('fill-forms',S+'application-form.pdf'); await page.wait_for_selector('text=fields found')
        await page.locator('.panel input[type=text]').nth(0).fill('අමර පෙරේරා'); e=await go(); f=await save()
        flds=pypdf.PdfReader(f).get_fields(); ok('fill forms unicode', not e and flds['full_name'].get('/V')=='අමර පෙරේරා', e)
        # 12 compress
        await open_tool('compress',S+'product-catalog.pdf'); await page.click('.seg button:has-text("Strong")'); e=await go(); f=await save(); ok('compress', os.path.getsize(f) < os.path.getsize(S+'product-catalog.pdf')/10, os.path.getsize(f))
        # 13 compare
        await page.goto(URL+'#/'); await page.goto(URL+'#/compare')
        await page.locator('.cmp-slot').nth(0).locator('input[type=file]').set_input_files(S+'annual-report.pdf'); await page.wait_for_timeout(800)
        await page.locator('.cmp-slot').nth(1).locator('input[type=file]').set_input_files(E+'annual-report-v2.pdf'); await page.wait_for_timeout(800)
        await page.click('.actions .btn-primary'); await page.wait_for_selector('.cmp-summary', timeout=120000)
        summ=await page.inner_text('.cmp-summary'); ins=await page.locator('.cmp-text ins').count(); ok('compare', ins>0 and re.search(r'6\s+of 6',summ) and re.search(r'24\s+words added',summ), summ.replace('\n',' '))
        # 14 flatten
        await open_tool('flatten',S+'application-form.pdf'); e=await go(); f=await save(); ok('flatten', not (pypdf.PdfReader(f).get_fields()))
        # 15 properties
        await open_tool('properties',E+'structured.pdf'); await page.wait_for_selector('.meta-box'); mb=await page.inner_text('.meta-box')
        await page.locator('.panel input[type=text]').nth(0).fill('New Title'); e=await go(); f=await save(); ok('properties', pypdf.PdfReader(f).metadata.title=='New Title' and 'Bookmarks 3' in mb.replace('\n',' '), mb.replace('\n',' '))
        # 16 protect
        await open_tool('protect',E+'structured.pdf'); await page.fill('input[placeholder="Password to open"]','pw12345'); await page.fill('input[placeholder="Repeat password"]','pw12345'); e=await go(); f=await save()
        info=subprocess.run(['qpdf','--show-encryption','--password=pw12345',f],capture_output=True,text=True).stdout; ok('protect AES256', 'R = 6' in info)
        prot=f
        # 17 unlock password
        await open_tool('unlock',prot); await page.wait_for_selector('input[placeholder="Password"]'); await page.fill('input[placeholder="Password"]','pw12345'); e=await go(); f=await save()
        r=pypdf.PdfReader(f); ok('unlock keeps structure', not r.is_encrypted and len(r.outline)==3, e)
        # 18 unlock restricted
        await open_tool('unlock',E+'restricted.pdf'); await page.wait_for_selector('.toggle:has-text("I own")'); await page.click('.toggle:has-text("I own")'); e=await go(); f=await save()
        ok('unlock restricted', not pypdf.PdfReader(f).is_encrypted, e)
        # 18b restricted file in another tool shows friendly error
        await open_tool('watermark',E+'restricted.pdf'); await page.click('.actions .btn-primary'); await page.wait_for_selector('.toast-error'); ok('restricted message', 'restricted' in (await toast_err())[0])
        # 19 sanitize
        await open_tool('sanitize',S+'annual-report.pdf'); e=await go(); f=await save(); md=pypdf.PdfReader(f).metadata; ok('sanitize', not md or not md.get('/Author'))
        # 20 images to pdf exif
        await open_tool('image-to-pdf',[E+'photo_exif6.jpg']); e=await go(); f=await save()
        pg=pypdf.PdfReader(f).pages[0]; ok('images to pdf exif upright', float(pg.mediabox.height)>float(pg.mediabox.width), 'portrait page expected')
        # 21 pdf to images
        await open_tool('pdf-to-image',S+'q3-summary.pdf'); e=await go(); ok('pdf to images', '3 files' in await page.inner_text('.result-title'))
        # 22 pdf to text
        await open_tool('pdf-to-text',S+'q3-summary.pdf'); e=await go(); f=await save(); ok('pdf to text', 'Lumen Freight' in open(f).read())
        # 23 pdf to word
        await open_tool('pdf-to-word',S+'annual-report.pdf'); e=await go(); f=await save()
        z=zipfile.ZipFile(f); xml=z.read('word/document.xml').decode(); ok('pdf to word', 'Annual Report 2026' in xml and 'Heading' in xml and 'w:br' in xml, f'{len(xml)} chars, media={len([n for n in z.namelist() if n.startswith("word/media")])}')
        # 24 OCR
        await open_tool('ocr',E+'scanned.pdf'); e=await go(timeout=240000); f=await save(0) if not e else None
        t=txt(f) if f else ''; ok('ocr', f and 'Invoice' in t and '48213' in t, e or t.strip()[:80].replace('\n',' '))
        # 25 digital signature
        await open_tool('digital-signature',S+'q3-summary.pdf'); await page.wait_for_selector('text=Choose .p12 or .pfx')
        await page.locator('.panel input[type=file]').set_input_files(os.path.join(HERE,'edge','test.p12')); await page.fill('input[placeholder="Certificate password"]','secret')
        await page.click('.actions .btn-primary'); await page.wait_for_selector('.result, .toast-error', timeout=60000)
        f=await save() if await page.locator('.result').count() else None
        sig=subprocess.run(['pdfsig',f],capture_output=True,text=True).stdout if f else ''; ok('digital signature', 'Signature is Valid' in sig, (await toast_err()) or '')
        # 26 editor: search, redact, form field
        await open_tool('edit',S+'annual-report.pdf'); await page.wait_for_selector('.ed-page canvas'); await page.wait_for_timeout(800)
        await page.keyboard.press('Control+f'); await page.fill('.find-bar input','strongest'); await page.wait_for_timeout(1200)
        cnt=await page.inner_text('.find-count'); ok('editor search', re.search(r'of (\d+)',cnt) and int(re.search(r'of (\d+)',cnt)[1])>=10, cnt)
        await page.keyboard.press('Escape')
        await page.evaluate("document.querySelector('.ed-viewer').scrollTop=0"); await page.wait_for_timeout(300)
        box=await page.locator('.ed-page').first.bounding_box()
        # title "Annual Report 2026" sits about 150pt from top, x 48pt; scale from page width
        s=box['width']/595.0
        await page.click('.ed-btn[title="Redact (permanently remove)"]')
        await page.mouse.move(box['x']+40*s, box['y']+122*s); await page.mouse.down(); await page.mouse.move(box['x']+300*s, box['y']+160*s, steps=5); await page.mouse.up()
        await page.click('.ed-btn[title="Form field"]'); await page.mouse.click(box['x']+300*s, box['y']+600*s)
        async with page.expect_download() as d:
            await page.click('text=Save PDF'); await page.wait_for_selector('.modal'); await page.click('.modal .btn-primary')
        dl=await d.value; f=O+'redacted.pdf'; await dl.save_as(f)
        t1=subprocess.run(['pdftotext','-f','1','-l','1',f,'-'],capture_output=True,text=True).stdout; t2=subprocess.run(['pdftotext','-f','2','-l','2',f,'-'],capture_output=True,text=True).stdout
        ok('redact removes text', 'Annual Report 2026' not in t1 and 'Letter from the CEO' in t2, repr(t1[:60]))
        # the form field was on the redacted page 1 so it is flattened; test form builder on its own page
        await open_tool('prepare-form',S+'q3-summary.pdf'); await page.wait_for_selector('.ed-page canvas'); await page.wait_for_timeout(600)
        box=await page.locator('.ed-page').first.bounding_box()
        await page.mouse.click(box['x']+100, box['y']+300)
        await page.select_option('.field-type','checkbox'); await page.mouse.click(box['x']+100, box['y']+360)
        async with page.expect_download() as d: await page.click('text=Save PDF')
        dl=await d.value; f=O+'form.pdf'; await dl.save_as(f); fl=pypdf.PdfReader(f).get_fields() or {}
        ok('prepare form', len(fl)==2, list(fl.keys()))
        # 27 sign (image signature)
        await open_tool('sign',S+'q3-summary.pdf'); await page.wait_for_selector('.sig-pad')
        pad=await page.locator('.sig-pad').bounding_box(); await page.mouse.move(pad['x']+40,pad['y']+100); await page.mouse.down(); await page.mouse.move(pad['x']+300,pad['y']+60,steps=8); await page.mouse.up()
        await page.click('.modal .btn-primary'); await page.wait_for_timeout(300); box=await page.locator('.ed-page').first.bounding_box(); await page.mouse.click(box['x']+300,box['y']+500)
        async with page.expect_download() as d: await page.click('text=Save PDF')
        dl=await d.value; f=O+'signed_image.pdf'; await dl.save_as(f); ok('sign (drawn)', os.path.getsize(f)>os.path.getsize(S+'q3-summary.pdf'))
        ok('no page errors', not errs, errs[:3])
        await b.close()
asyncio.run(main())
print('\nSUMMARY', sum(1 for r in results if r[1]), 'passed,', sum(1 for r in results if not r[1]), 'failed')
