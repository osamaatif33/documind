import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export async function loadPdf(data) {
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const tc = await page.getTextContent();
    let text = '';
    for (const it of tc.items) text += it.str + (it.hasEOL ? '\n' : ' ');
    pages.push({ n, text: text.replace(/[ \t]+/g, ' ').replace(/\n+/g, ' ').trim() });
  }
  return { pdf, pages };
}

const norm = s => s.replace(/\s+/g, ' ').trim().toLowerCase();

// Draw the page into a canvas and highlight the lines that belong to the cited passage.
export async function renderPage(pdf, n, canvas, overlay, passageText, width) {
  const page = await pdf.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, width / base.width);
  const vp = page.getViewport({ scale });
  const dpr = window.devicePixelRatio || 1;
  canvas.width = vp.width * dpr; canvas.height = vp.height * dpr;
  canvas.style.width = vp.width + 'px'; canvas.style.height = vp.height + 'px';
  overlay.width = canvas.width; overlay.height = canvas.height;
  overlay.style.width = canvas.style.width; overlay.style.height = canvas.style.height;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const o = overlay.getContext('2d');
  o.setTransform(dpr, 0, 0, dpr, 0, 0);
  o.clearRect(0, 0, vp.width, vp.height);
  if (!passageText) return;
  const hay = norm(passageText);
  const tc = await page.getTextContent();
  o.fillStyle = 'rgba(250, 204, 21, 0.38)';
  for (const it of tc.items) {
    const s = norm(it.str);
    if (s.length < 4 || !hay.includes(s)) continue;
    const t = pdfjs.Util.transform(vp.transform, it.transform);
    const h = Math.hypot(t[2], t[3]);
    o.fillRect(t[4] - 2, t[5] - h * 0.85, it.width * scale + 4, h * 1.1);
  }
}
