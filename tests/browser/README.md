# Browser test suite

End to end test of every Codexus PDF tool in a real browser. Each output file is checked with independent tools (pypdf, pdftotext, qpdf, pdfsig).

Requirements: Python 3 with `playwright`, `pypdf`, `reportlab` and `Pillow`, plus `qpdf`, `poppler-utils` and `openssl`.

```bash
npm run build && npx vite preview --port 4173 &
python3 tests/browser/make_samples.py
python3 tests/browser/make_edge.py
python3 tests/browser/full_e2e.py
```
