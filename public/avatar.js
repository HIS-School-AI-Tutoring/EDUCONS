/* Photo avatar: animates a portrait picture on a canvas.
   The mouth takes the shape of each sound (see lipsync.js): lips round or spread by
   warping the mouth sideways, the jaw drops by warping the lower lip and chin down
   in thin columns, and teeth and tongue are painted inside the opening;
   the eyes blink with eyelids painted in the skin's own colour, and the
   whole portrait breathes and nods. Positions below are pixels of the
   source picture; change AVATAR_CONFIG to use another portrait. */
(function (root) {
  const AVATAR_CONFIG = {
    src: 'assets/avatar.webp',
    width: 608, height: 720,
    // Mouth line: left corner, lowest middle point, right corner.
    mouth: { l: [259, 366], c: [310, 378], r: [365, 358], open: 24, jawBottom: 468 },
    // Eye whites as ellipses, and a point of eyelid skin above each eye.
    eyes: [
      { cx: 254, cy: 275, rx: 26, ry: 15, skin: [254, 300], tilt: -0.04 },
      { cx: 357, cy: 268, rx: 28, ry: 15, skin: [357, 293], tilt: 0.1 }
    ]
  };

  const REST = { open: 0, spread: 0, round: 0, teeth: 0, lower: 0, tongue: 0 };

  // Point on the mouth line (a quadratic curve through l, c, r) at x.
  function mouthCurve(m) {
    const [lx, ly] = m.l, [cx, cy] = m.c, [rx, ry] = m.r;
    const kx = (4 * cx - lx - rx) / 2, ky = (4 * cy - ly - ry) / 2;
    return x => {
      // Solve x(t) for t with a few Newton steps.
      let t = (x - lx) / (rx - lx);
      for (let i = 0; i < 6; i++) {
        const xt = (1 - t) * (1 - t) * lx + 2 * (1 - t) * t * kx + t * t * rx;
        const dx = 2 * (1 - t) * (kx - lx) + 2 * t * (rx - kx);
        t = Math.min(1, Math.max(0, t - (xt - x) / (dx || 1)));
      }
      return (1 - t) * (1 - t) * ly + 2 * (1 - t) * t * ky + t * t * ry;
    };
  }

  function pixel(img, x, y) {
    const c = makeCanvas(1, 1), g = c.getContext('2d');
    g.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
    const d = g.getImageData(0, 0, 1, 1).data;
    return `rgb(${d[0]},${d[1]},${d[2]})`;
  }
  let makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // Draws one frame. s: a mouth shape (open, spread, round, teeth, lower, tongue) and blink 0..1
  let work = null, wg = null;
  function drawFrame(g, img, cfg, s, skins) {
    const m = cfg.mouth, curve = mouthCurve(m);
    const span = m.r[0] - m.l[0], mid = m.c[0], cy = m.c[1];
    // 1. Lips pushed forward (round) pull the mouth corners in; a smile (spread) pushes them out.
    const kk = 0.46 * (s.round || 0) - 0.14 * (s.spread || 0);
    let src = img;
    if (Math.abs(kk) > 0.01) {
      if (!work) { work = makeCanvas(cfg.width, cfg.height); wg = work.getContext('2d'); }
      wg.drawImage(img, 0, 0, cfg.width, cfg.height);
      const R = span * 0.78, bands = [[cy - 26, 8, 0.35], [cy - 18, 10, 0.8], [cy - 8, 16, 1], [cy + 8, 14, 0.85], [cy + 22, 12, 0.45]];
      for (const [y0, h, wgt] of bands) {
        for (let x = Math.ceil(mid - R); x <= mid + R; x++) {
          const u = Math.abs(x - mid) / R, w = (1 - u * u) * (1 - u * u);
          const sx = mid + (x - mid) * (1 + kk * w * wgt);
          wg.drawImage(img, sx, y0, 1, h, x, y0, 1, h);
        }
      }
      src = work;
    }
    g.clearRect(0, 0, cfg.width, cfg.height);
    g.drawImage(src, 0, 0, cfg.width, cfg.height);
    const open = Math.max(0, s.open || 0) * m.open;
    if (open > 0.5) {
      const halfW = span / 2 * (1 + 0.15 * (s.spread || 0) - 0.42 * (s.round || 0));
      const pw = 0.9 - 0.55 * (s.round || 0);
      const upFrac = 0.18 + 0.16 * (s.round || 0);
      const lift = x => {
        const u = (x - mid) / halfW;
        return Math.abs(u) >= 1 ? 0 : open * Math.pow(Math.cos(u * Math.PI / 2), pw);
      };
      const x0 = Math.ceil(mid - halfW), x1 = Math.floor(mid + halfW);
      const topY = x => curve(x) - lift(x) * upFrac, botY = x => curve(x) + lift(x) * (1 - upFrac);
      // 2. The inside of the mouth.
      g.save();
      g.beginPath();
      g.moveTo(x0, curve(x0));
      for (let x = x0; x <= x1; x++) g.lineTo(x, topY(x));
      for (let x = x1; x >= x0; x--) g.lineTo(x, botY(x));
      g.closePath();
      const grad = g.createLinearGradient(0, cy - open * 0.3, 0, cy + open);
      grad.addColorStop(0, '#250a0c'); grad.addColorStop(0.65, '#45131a'); grad.addColorStop(1, '#7a3036');
      g.fillStyle = grad;
      g.fill();
      g.clip();
      // Tongue.
      const tg = s.tongue || 0;
      if (tg > 0.05 && open > 4) {
        g.fillStyle = '#c45a62';
        g.beginPath();
        if ((s.teeth || 0) > 0.6 && tg > 0.8) g.ellipse(mid, topY(mid) + open * 0.35, halfW * 0.38, open * 0.32, 0, 0, Math.PI * 2);
        else g.ellipse(mid, botY(mid) - open * 0.12, halfW * 0.5, open * 0.28 * tg + 1, 0, 0, Math.PI * 2);
        g.fill();
      }
      // Upper and lower teeth.
      const tw = halfW * (0.6 + 0.15 * (s.spread || 0));
      if ((s.teeth || 0) > 0.05) {
        const th = Math.min(open * 0.55, 6.5) * s.teeth;
        g.fillStyle = '#ebe3d6';
        g.beginPath();
        for (let x = mid - tw; x <= mid + tw; x++) g.lineTo(x, topY(x) - 1);
        for (let x = mid + tw; x >= mid - tw; x--) g.lineTo(x, topY(x) + th);
        g.fill();
      }
      if ((s.lower || 0) > 0.05) {
        const lh = Math.min(open * 0.4, 4.5) * s.lower;
        g.fillStyle = '#e4dacd';
        g.beginPath();
        for (let x = mid - tw * 0.85; x <= mid + tw * 0.85; x++) g.lineTo(x, botY(x) + 1);
        for (let x = mid + tw * 0.85; x >= mid - tw * 0.85; x--) g.lineTo(x, botY(x) - lh);
        g.fill();
      }
      g.restore();
      // 3. Lower lip and jaw drop, column by column; the upper lip lifts a little.
      for (let x = x0; x <= x1; x++) {
        const dy = lift(x) * (1 - upFrac), y0 = Math.floor(curve(x)) + 1, h = m.jawBottom - y0;
        if (h > 0 && dy > 0.2) g.drawImage(src, x, y0, 1, h, x, y0 + dy, 1, h);
        const up = lift(x) * upFrac, y1 = Math.floor(curve(x)), hh = 18;
        if (up > 0.3) g.drawImage(src, x, y1 - hh, 1, hh, x, y1 - hh - up, 1, hh);
      }
      // Jaw: the chin below the moving lip follows at the edges too.
      const jaw = open * (1 - upFrac) * 0.55, jx0 = mid - span * 0.75, jx1 = mid + span * 0.75;
      for (let x = Math.ceil(jx0); x <= jx1; x++) {
        if (x >= x0 && x <= x1) continue;
        const u = Math.min(1, Math.abs(x - mid) / (span * 0.75)), dy = jaw * (1 - u * u);
        const y0 = Math.floor(curve(Math.min(Math.max(x, m.l[0]), m.r[0]))) + 6, h = m.jawBottom - y0;
        if (dy > 0.3 && h > 0) g.drawImage(src, x, y0, 1, h, x, y0 + dy, 1, h);
      }
    }
    if (s.blink > 0.02) {
      cfg.eyes.forEach((e, i) => {
        const b = Math.min(1, s.blink);
        g.save();
        g.translate(e.cx, e.cy); g.rotate(e.tilt || 0);
        g.beginPath(); g.ellipse(0, 0, e.rx + 1, e.ry + 1, 0, 0, Math.PI * 2); g.clip();
        g.filter = 'blur(0.6px)';
        // Upper lid comes down to the closing line; the lower lid rises a little.
        const close = e.ry * 0.38, lidY = -e.ry - 1 + (e.ry + 1 + close) * b, lowY = e.ry + 1 - (e.ry + 1 - close) * b;
        const lg = g.createLinearGradient(0, -e.ry, 0, close);
        lg.addColorStop(0, 'rgb(158,84,48)'); lg.addColorStop(0.45, 'rgb(205,116,74)'); lg.addColorStop(1, skins[i]);
        g.fillStyle = lg;
        g.beginPath();
        g.moveTo(-e.rx - 2, -e.ry - 2); g.lineTo(e.rx + 2, -e.ry - 2); g.lineTo(e.rx + 2, lidY);
        g.quadraticCurveTo(0, lidY + e.ry * 0.45 * b, -e.rx - 2, lidY);
        g.fill();
        if (b > 0.5) {
          g.fillStyle = skins[i];
          g.beginPath();
          g.moveTo(-e.rx - 2, e.ry + 2); g.lineTo(e.rx + 2, e.ry + 2); g.lineTo(e.rx + 2, lowY);
          g.quadraticCurveTo(0, lowY + e.ry * 0.45 * b, -e.rx - 2, lowY);
          g.fill();
        }
        g.filter = 'none';
        g.strokeStyle = 'rgba(45,22,12,.9)'; g.lineWidth = 1.8 + b * 1.8; g.lineCap = 'round';
        g.beginPath();
        g.moveTo(-e.rx, lidY); g.quadraticCurveTo(0, lidY + e.ry * 0.45 * b, e.rx, lidY);
        g.stroke();
        g.restore();
      });
    }
  }

  function create(host, cfg = AVATAR_CONFIG) {
    const canvas = makeCanvas(cfg.width, cfg.height);
    canvas.className = 'portrait';
    canvas.setAttribute('role', 'img');
    host.innerHTML = '';
    host.append(canvas);
    const g = canvas.getContext('2d');
    const img = new Image();
    let ready = false, skins = ['#d9a383', '#d9a383'];
    let talking = false, mood = 'neutral';
    let tl = null, lineStart = 0, unitsPerMs = 0.0125, rate = 1, anchorU = 0, anchorT = 0, lineSpeedSet = false;
    let cur = { ...REST }, blinkAt = 0, blinkStart = -1, dirty = true, idleShape = REST, nextIdle = 0;
    const reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

    img.onload = () => {
      ready = true;
      try { skins = cfg.eyes.map(e => pixel(img, e.skin[0], e.skin[1])); } catch {}
      drawFrame(g, img, cfg, { ...REST, blink: 0 }, skins);
    };
    img.src = cfg.src;

    // Where the voice is now, in timeline units.
    const unitsNow = () => anchorU + (performance.now() - anchorT) * unitsPerMs * rate;

    function frame(t) {
      requestAnimationFrame(frame);
      if (!ready) return;
      let target = REST;
      if (talking && tl && window.LipSync) target = LipSync.shapeAt(tl, unitsNow());
      else if (talking) {
        // No text to follow (rare): a gentle generic talking motion.
        if (t > nextIdle) { const keys = ['A', 'E', 'O', 'DTLN', 'MBP', 'I']; idleShape = (window.LipSync?.SHAPES || {})[keys[(Math.random() * keys.length) | 0]] || REST; nextIdle = t + 110 + Math.random() * 80; }
        target = idleShape;
      }
      const k = reduce ? 1 : 0.5;
      let moved = 0;
      for (const key in REST) { const d = (target[key] ?? 0) - cur[key]; cur[key] += d * k; moved += Math.abs(d); }
      let blink = 0;
      if (!reduce) {
        if (blinkStart < 0 && t > blinkAt) { blinkStart = t; blinkAt = t + 2400 + Math.random() * 3400; }
        if (blinkStart >= 0) {
          const p = (t - blinkStart) / 170;
          blink = p < 0.5 ? p * 2 : Math.max(0, 2 - p * 2);
          if (p >= 1) blinkStart = -1;
        }
      }
      if (moved > 0.004 || blink > 0 || dirty) { drawFrame(g, img, cfg, { ...cur, blink }, skins); dirty = blink > 0; }
    }
    requestAnimationFrame(frame);

    return {
      canvas,
      setMood(m) { mood = m || 'neutral'; host.dataset.mood = mood; },
      talk(on) { talking = !!on; host.classList.toggle('talking', talking); if (!on) tl = null; },
      // A new spoken line starts.
      line(text, r = 1) {
        tl = window.LipSync ? LipSync.timeline(String(text || '')) : null;
        rate = r; anchorU = 0; anchorT = performance.now(); lineStart = anchorT; lineSpeedSet = false;
      },
      // Milliseconds heard so far in the current line (Claude voice).
      position(ms) {
        const u = ms * unitsPerMs * rate;
        if (Math.abs(u - unitsNow()) > 0.4) { anchorU = u; anchorT = performance.now(); }
      },
      // The voice reached this character (browser voices report each word).
      charAt(i) {
        if (!tl) return;
        const u = tl.charUnits[Math.min(i, tl.charUnits.length - 1)], now = performance.now();
        // Learn this voice's speed from how long the words so far took.
        if (u > 3 && now - lineStart > 300) unitsPerMs = unitsPerMs * 0.6 + (u / ((now - lineStart) * rate)) * 0.4;
        anchorU = u; anchorT = now;
      },
      // A line finished: learn the real speed for the next lines.
      lineEnded(ms) { if (tl && tl.total > 4 && ms > 400) unitsPerMs = Math.min(0.03, Math.max(0.006, unitsPerMs * 0.5 + tl.total / (ms * rate) * 0.5)); },
      blink() { blinkStart = performance.now(); }
    };
  }

  root.PhotoAvatar = { create, drawFrame, AVATAR_CONFIG, setCanvasFactory(f) { makeCanvas = f; } };
})(typeof window !== 'undefined' ? window : globalThis);
