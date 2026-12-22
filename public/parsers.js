/* File readers for EduCons study materials: PDF, Word (.docx), PowerPoint (.pptx) and text.
   Every reader takes an ArrayBuffer and returns plain text.
   Libraries are this page's own files under lib/, loaded on first use. */
(function (root) {
  const LIB = {
    pdf: 'lib/pdf.min.js',
    docx: 'lib/mammoth.browser.min.js',
    zip: 'lib/jszip.min.js'
  };
  const loading = {};
  function load(src) {
    if (typeof document === 'undefined') return Promise.resolve();
    if (!loading[src]) {
      loading[src] = new Promise((ok, fail) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = ok;
        s.onerror = () => { delete loading[src]; fail(new Error('Could not load the file reader')); };
        document.head.appendChild(s);
      });
    }
    return loading[src];
  }

  const ext = name => (String(name).split('.').pop() || '').toLowerCase();
  const KINDS = {
    pdf: 'pdf', docx: 'word', doc: 'word-old', pptx: 'pptx', ppt: 'ppt-old',
    xlsx: 'excel', xls: 'excel', xlsm: 'excel', ods: 'excel', csv: 'excel',
    txt: 'text', md: 'text', json: 'text', html: 'html', htm: 'html', rtf: 'text', xml: 'text',
    zip: 'zip', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image'
  };
  const kindOf = name => KINDS[ext(name)] || 'unknown';
  const ACCEPT = '.pdf,.docx,.pptx,.txt,.md,.doc,.ppt';
  // The kinds EduCons takes as study material.
  const MATERIAL = new Set(['pdf', 'word', 'pptx', 'text', 'word-old', 'ppt-old']);

  const decodeXml = s => s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

  const tidy = t => String(t).replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  function text(buf) {
    let t = new TextDecoder('utf-8').decode(buf);
    if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
    return tidy(t);
  }

  function html(buf) {
    const raw = new TextDecoder('utf-8').decode(buf)
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ');
    return tidy(decodeXml(raw).replace(/[ \t]{2,}/g, ' '));
  }

  async function pdfDoc(buf) {
    await load(LIB.pdf);
    const lib = root.pdfjsLib;
    if (typeof document !== 'undefined') lib.GlobalWorkerOptions.workerSrc = LIB.pdf.replace('pdf.min.js', 'pdf.worker.min.js');
    return lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  }

  async function pdf(buf, onProgress) {
    const doc = await pdfDoc(buf);
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let line = '';
      for (const it of tc.items) line += it.str + (it.hasEOL ? '\n' : ' ');
      pages.push(`[Page ${i}]\n` + tidy(line));
      if (onProgress) onProgress(i / doc.numPages);
    }
    const body = pages.join('\n\n');
    const letters = body.replace(/\[Page \d+\]/g, '').replace(/\s/g, '').length;
    return { text: body, pages: doc.numPages, scanned: letters < 40 * doc.numPages, doc };
  }

  // Draws PDF pages as JPEG blobs, for reading scanned books with Claude's vision.
  async function pdfPageImages(doc, from, to, scale = 1.6) {
    const out = [];
    for (let i = from; i <= Math.min(to, doc.numPages); i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      out.push(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82)));
    }
    return out;
  }

  async function docx(buf) {
    await load(LIB.docx);
    const r = await root.mammoth.extractRawText({ arrayBuffer: buf });
    return tidy(r.value);
  }

  async function zipOpen(buf) {
    await load(LIB.zip);
    return root.JSZip.loadAsync(buf);
  }

  const slideNo = p => +(p.match(/(\d+)\.xml$/) || [0, 0])[1];
  function slideText(xml) {
    return xml.split(/<\/a:p>/).map(p => {
      const runs = [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => decodeXml(m[1]));
      return runs.join('');
    }).filter(s => s.trim()).join('\n');
  }

  async function pptx(buf) {
    const z = await zipOpen(buf);
    const slides = Object.keys(z.files).filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => slideNo(a) - slideNo(b));
    const out = [];
    for (const p of slides) {
      const n = slideNo(p);
      let t = slideText(await z.file(p).async('string'));
      const notes = z.file(`ppt/notesSlides/notesSlide${n}.xml`);
      if (notes) {
        const nt = slideText(await notes.async('string')).replace(/^\d+$/gm, '').trim();
        if (nt) t += `\n(Speaker notes: ${nt})`;
      }
      out.push(`[Slide ${n}]\n${t}`);
    }
    return tidy(out.join('\n\n'));
  }

  // Reads one file. Returns [{name, kind, text, scanned?, doc?, blob?}] (a zip gives many).
  async function read(name, buf, onProgress) {
    const kind = kindOf(name);
    switch (kind) {
      case 'pdf': { const r = await pdf(buf, onProgress); return [{ name, kind, text: r.text, pages: r.pages, scanned: r.scanned, doc: r.doc }]; }
      case 'word': return [{ name, kind, text: await docx(buf) }];
      case 'pptx': return [{ name, kind, text: await pptx(buf) }];
      case 'text': return [{ name, kind, text: text(buf) }];
      case 'word-old': throw new Error('Old Word files (.doc) are not supported. Open the file and save it as .docx');
      case 'ppt-old': throw new Error('Old PowerPoint files (.ppt) are not supported. Save it as .pptx');
      default: throw new Error('EduCons takes PDF, Word (.docx), PowerPoint (.pptx) and text files');
    }
  }

  root.Parsers = { read, kindOf, ACCEPT, MATERIAL, pdfPageImages, slideText, decodeXml, tidy };
})(typeof window !== 'undefined' ? window : globalThis);
