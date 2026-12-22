/* Lip-sync: turns the words being spoken into a timed list of mouth shapes
   (visemes), for English and Arabic. Each viseme has a relative duration;
   the avatar walks through them as the voice reports its progress. */
(function (root) {
  // Mouth shapes. open: jaw; spread: corners pulled wide; round: lips pushed forward;
  // teeth: upper teeth showing; lower: lower teeth showing; tongue: tongue showing.
  const SHAPES = {
    rest: { open: 0, spread: 0, round: 0, teeth: 0, lower: 0, tongue: 0 },
    MBP: { open: 0, spread: -0.1, round: 0.1, teeth: 0, lower: 0, tongue: 0 },
    FV: { open: 0.16, spread: 0.1, round: 0, teeth: 1, lower: 0, tongue: 0 },
    TH: { open: 0.24, spread: 0.1, round: 0, teeth: 0.7, lower: 0, tongue: 1 },
    DTLN: { open: 0.32, spread: 0.15, round: 0, teeth: 0.7, lower: 0.2, tongue: 0.5 },
    SZ: { open: 0.13, spread: 0.35, round: 0, teeth: 1, lower: 1, tongue: 0 },
    SH: { open: 0.26, spread: -0.1, round: 0.55, teeth: 0.9, lower: 0.6, tongue: 0 },
    KG: { open: 0.42, spread: 0.1, round: 0, teeth: 0.3, lower: 0, tongue: 0.2 },
    H: { open: 0.35, spread: 0, round: 0, teeth: 0.2, lower: 0, tongue: 0 },
    R: { open: 0.26, spread: -0.1, round: 0.6, teeth: 0.3, lower: 0, tongue: 0 },
    W: { open: 0.16, spread: -0.2, round: 1, teeth: 0, lower: 0, tongue: 0 },
    A: { open: 1, spread: 0.1, round: 0, teeth: 0.5, lower: 0, tongue: 0.15 },
    E: { open: 0.55, spread: 0.45, round: 0, teeth: 0.7, lower: 0.2, tongue: 0.1 },
    I: { open: 0.25, spread: 0.8, round: 0, teeth: 0.9, lower: 0.5, tongue: 0 },
    O: { open: 0.62, spread: -0.15, round: 0.8, teeth: 0.2, lower: 0, tongue: 0 },
    U: { open: 0.3, spread: -0.2, round: 1, teeth: 0, lower: 0, tongue: 0 }
  };
  const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);
  const DUR = v => v === 'rest' ? 0.35 : VOWELS.has(v) ? 1.3 : v === 'MBP' ? 0.95 : 0.75;

  /* ---- English: spelling rules good enough for mouth shapes ---- */
  const EN_MULTI = [
    ['tch', ['SH']], ['igh', ['A', 'I']], ['ough', ['O']], ['tion', ['SH', 'U', 'DTLN']], ['sion', ['SH', 'U', 'DTLN']],
    ['th', ['TH']], ['sh', ['SH']], ['ch', ['SH']], ['ph', ['FV']], ['wh', ['W']], ['ck', ['KG']], ['ng', ['KG']], ['qu', ['KG', 'W']],
    ['oo', ['U']], ['ee', ['I']], ['ea', ['I']], ['ai', ['E']], ['ay', ['E', 'I']], ['oa', ['O']], ['ow', ['O', 'U']], ['ou', ['A', 'U']],
    ['oi', ['O', 'I']], ['oy', ['O', 'I']], ['au', ['O']], ['aw', ['O']], ['ie', ['I']], ['ey', ['E', 'I']], ['ew', ['I', 'U']], ['er', ['R']], ['ir', ['R']], ['ur', ['R']], ['ar', ['A', 'R']], ['or', ['O', 'R']]
  ];
  const EN_ONE = {
    a: 'A', e: 'E', i: 'I', o: 'O', u: 'U', y: 'I', b: 'MBP', m: 'MBP', p: 'MBP', f: 'FV', v: 'FV',
    d: 'DTLN', t: 'DTLN', n: 'DTLN', l: 'DTLN', s: 'SZ', z: 'SZ', c: 'KG', k: 'KG', g: 'KG', q: 'KG',
    x: 'KG', j: 'SH', r: 'R', w: 'W', h: 'H'
  };
  function englishWord(w) {
    const out = [];
    w = w.toLowerCase();
    // Silent final e (make, time), but not in short words (he, be, the).
    if (w.length > 3 && w.endsWith('e') && !/[aeiouy]e$/.test(w)) w = w.slice(0, -1);
    for (let i = 0; i < w.length;) {
      const m = EN_MULTI.find(([g]) => w.startsWith(g, i));
      if (m) { out.push(...m[1]); i += m[0].length; continue; }
      const ch = w[i];
      if (ch === 'c' && /[eiy]/.test(w[i + 1] || '')) out.push('SZ');
      else if (ch === 'x') out.push('KG', 'SZ');
      else if (/[0-9]/.test(ch)) out.push('A', 'DTLN');
      else if (EN_ONE[ch]) out.push(EN_ONE[ch]);
      // Double letters are one sound.
      i += ch === w[i + 1] && !/[aeiou]/.test(ch) ? 2 : 1;
    }
    return out;
  }

  /* ---- Arabic letters ---- */
  const AR = {
    'ا': 'A', 'آ': 'A', 'أ': 'A', 'إ': 'I', 'ى': 'A', 'ة': 'A', 'و': 'U', 'ؤ': 'U', 'ي': 'I', 'ئ': 'I',
    'ب': 'MBP', 'م': 'MBP', 'ف': 'FV', 'ث': 'TH', 'ذ': 'TH', 'ظ': 'TH',
    'ت': 'DTLN', 'د': 'DTLN', 'ط': 'DTLN', 'ن': 'DTLN', 'ل': 'DTLN', 'ض': 'DTLN',
    'س': 'SZ', 'ص': 'SZ', 'ز': 'SZ', 'ش': 'SH', 'ج': 'SH', 'ر': 'R',
    'ك': 'KG', 'ق': 'KG', 'غ': 'KG', 'خ': 'KG', 'ح': 'H', 'ه': 'H', 'ع': 'H', 'ء': 'H'
  };
  const AR_MARK = { '\u064E': 'A', '\u0650': 'I', '\u064F': 'U', '\u064B': 'A', '\u064D': 'I', '\u064C': 'U' };
  function arabicWord(w) {
    const out = [];
    const chars = [...w];
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i], v = AR[ch];
      if (AR_MARK[ch]) { out.push(AR_MARK[ch]); continue; }
      if (!v) continue;
      out.push(v);
      // Written Arabic usually leaves short vowels out: add a short one after a consonant
      // that is not followed by a long vowel or a vowel mark.
      const next = chars[i + 1];
      if (!VOWELS.has(v) && next && !AR_MARK[next] && !VOWELS.has(AR[next] || '') && i < chars.length - 1) out.push('a');
    }
    return out;
  }

  // Builds the timeline for a line of text: [{v, start, dur, char}], total units, and
  // a map from character index to units (for voices that report word boundaries).
  function timeline(text) {
    const items = [], charUnits = new Float32Array(text.length + 1);
    let t = 0;
    const re = /([\p{L}\p{N}\u064B-\u0652']+)|([.,!?;:؟،…\n]+)|(\s+)|(.)/gu;
    let m, last = 0;
    while ((m = re.exec(text))) {
      for (let k = last; k <= m.index; k++) charUnits[k] = t;
      last = m.index + 1;
      if (m[1]) {
        const w = m[1];
        const vis = /[\u0600-\u06FF]/.test(w) ? arabicWord(w) : englishWord(w);
        for (let v of vis) {
          let d = DUR(v);
          if (v === 'a') { v = 'A'; d = 0.6; }
          items.push({ v, start: t, dur: d, char: m.index });
          t += d;
        }
      } else if (m[2]) { items.push({ v: 'rest', start: t, dur: 2, char: m.index }); t += 2; }
      else if (m[3]) { items.push({ v: 'rest', start: t, dur: 0.35, char: m.index }); t += 0.35; }
    }
    for (let k = last; k <= text.length; k++) charUnits[k] = t;
    return { items, total: t, charUnits };
  }

  // Shape at a position in units, blended with the next shape near the boundary.
  function shapeAt(tl, u) {
    const it = tl.items;
    if (!it.length || u >= tl.total) return SHAPES.rest;
    let lo = 0, hi = it.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (it[mid].start <= u) lo = mid; else hi = mid - 1; }
    const cur = it[lo], nxt = it[lo + 1];
    const a = SHAPES[cur.v] || SHAPES.rest;
    const p = (u - cur.start) / cur.dur;
    if (!nxt || p < 0.6) return a;
    const b = SHAPES[nxt.v] || SHAPES.rest, k = (p - 0.6) / 0.4 * 0.5;
    const out = {};
    for (const key in a) out[key] = a[key] + (b[key] - a[key]) * k;
    return out;
  }

  root.LipSync = { timeline, shapeAt, SHAPES, englishWord, arabicWord };
})(typeof window !== 'undefined' ? window : globalThis);
