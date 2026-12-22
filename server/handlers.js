// Server side of EduCons, the private English tutor.
// Holds the Gemini API key (it is never sent to the browser) and streams
// Gemini's replies, with Google Search for up-to-date answers.
const env = process.env;
const API_KEY = (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '').trim();
const MODEL = (env.GEMINI_MODEL || 'gemini-3.8-flash').trim();
// Used when the main model's free daily limit is used up. Set to "none" to turn off.
// Tried in order when the main model has no free quota left (or none at all on this key).
// A comma-separated list. Set to "none" to turn off.
const FALLBACKS = env.GEMINI_FALLBACK_MODEL === 'none' ? [] : (env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite').split(',').map(m => m.trim()).filter(Boolean);
const MAX_TOKENS = Math.min(+env.MAX_TOKENS || 4096, 16000);
// Google Search grounding is not part of the Gemini free tier, so it is off unless WEB_SEARCH=on
// (for a key with billing). If Google refuses it, the answer is retried without it.
const WEB_SEARCH = env.WEB_SEARCH === 'on';
let searchBlockedUntil = 0;
const ACCESS_CODE = (env.ACCESS_CODE || '').trim();
const RATE = +env.RATE_LIMIT_PER_10_MIN || 40;
const GEMINI_BASE = (env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');

/* ---------- helpers ---------- */
async function readJson(req, limit = 24 * 1024 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Request too large'), { status: 413 }); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
const hits = new Map();
function limited(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'x').split(',')[0].trim();
  const now = Date.now(), win = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter(t => now - t < win);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > RATE;
}
function codeOk(req) {
  if (!ACCESS_CODE) return true;
  const got = String(req.headers['x-access-code'] || '');
  return got.length === ACCESS_CODE.length && got === ACCESS_CODE;
}

/* ---------- GET /api/config ---------- */
export async function config(req, res) {
  send(res, 200, {
    webSearch: WEB_SEARCH,
    accessCode: !!ACCESS_CODE,
    // The free Gemini tier may use messages to improve Google's products.
    privacyNotice: env.PRIVACY_NOTICE !== 'off',
    ready: !!API_KEY
  });
}

/* ---------- POST /api/chat (Server-Sent Events) ---------- */
// Gemini wants {role: "user" | "model", parts: [...]}.
// Pictures (scanned pages) and a voice message go with the last user turn.
function toContents(messages, media) {
  const contents = messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  if (media.length) contents[contents.length - 1].parts.unshift(...media.map(i => ({ inlineData: { mimeType: i.type, data: i.data } })));
  return contents;
}
// What kind of limit a 429 answer is about: "zero" (this key has no free quota for it),
// "day" (the daily quota is used up) or "minute" (too many at once).
function quotaKind(err) {
  const text = JSON.stringify(err || {});
  if (/limit:\s*0\b|"quotaValue":"0"/i.test(text)) return 'zero';
  if (/PerDay|per day|daily/i.test(text)) return 'day';
  return 'minute';
}
function retryDelayMs(err) {
  const d = (err?.error?.details || []).find(x => x.retryDelay)?.retryDelay;
  const secs = parseFloat(String(d || '').replace('s', ''));
  return Number.isFinite(secs) ? secs * 1000 : 0;
}
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const shortErr = e => String(e?.error?.message || JSON.stringify(e || {})).slice(0, 300);

// Opens a streaming answer. On a 429 it drops Google Search first (the free tier has none),
// then waits once for a short per-minute limit, then moves to the next model.
// Returns the fetch Response or throws {code, message}.
async function openStream(request, signal) {
  const models = [MODEL, ...FALLBACKS].filter((m, i, a) => m && a.indexOf(m) === i);
  let body = request, kinds = [], lastErr = null;
  if (body.tools && Date.now() < searchBlockedUntil) { const { tools, ...rest } = body; body = rest; }
  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
        body: JSON.stringify(body)
      });
      if (r.ok) return r;
      const err = await r.json().catch(() => ({}));
      lastErr = { status: r.status, err };
      console.error(`gemini ${model} ${r.status}${body.tools ? ' (with Google Search)' : ''}: ${shortErr(err)}`);
      if (r.status === 429) {
        if (body.tools) { // try the same model without Google Search
          const { tools, ...rest } = body; body = rest;
          searchBlockedUntil = Date.now() + 30 * 60 * 1000;
          continue;
        }
        const kind = quotaKind(err);
        kinds.push(kind);
        const wait = retryDelayMs(err);
        if (kind === 'minute' && attempt === 0 && wait <= 8000) { await sleep(wait || 2000); continue; }
        break; // next model
      }
      if (r.status >= 500 && attempt < 2) { await sleep(1200 * (attempt + 1)); continue; }
      if (r.status === 400 && body.tools && /search|tool|grounding/i.test(shortErr(err))) { const { tools, ...rest } = body; body = rest; continue; }
      break;
    }
    if (lastErr?.status !== 429 && lastErr?.status !== 404) break; // other errors don't depend on the model
  }
  if (lastErr?.status === 429) {
    if (kinds.includes('minute')) throw { code: 'rate_limited', message: 'Lots of learners are asking at the same time. Please wait a minute and try again.' };
    if (kinds.every(k => k === 'zero')) throw { code: 'server_error', message: 'This Gemini key has no free quota for these models. Check GEMINI_MODEL in the hosting settings.' };
    throw { code: 'daily_quota', message: "Today's free AI limit has been reached. It starts again at 10 AM Cairo time (midnight Pacific). Please come back then." };
  }
  if (lastErr?.status === 400 && /API key/i.test(JSON.stringify(lastErr.err))) throw { code: 'server_error', message: 'The server Gemini key is missing or wrong.' };
  if (lastErr?.status === 403) throw { code: 'server_error', message: 'The Gemini key is not allowed to use this model. Check GEMINI_MODEL and the key in AI Studio.' };
  if (lastErr?.status === 404) throw { code: 'server_error', message: 'Gemini does not know this model name. Check GEMINI_MODEL in the hosting settings.' };
  throw { code: 'server_error', message: 'The AI request failed. Please try again.' };
}

export async function chat(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  if (!codeOk(req)) return send(res, 401, { error: 'Access code needed', code: 'bad_code' });
  if (limited(req)) return send(res, 429, { error: 'Too many requests', code: 'rate_limited' });
  if (!API_KEY) return send(res, 500, { error: 'GEMINI_API_KEY is not set on the server.', code: 'server_error' });
  let body;
  try { body = await readJson(req); } catch (e) { return send(res, e.status || 400, { error: 'Bad request' }); }

  // The page sends a prompt string or a list of {role, content} turns.
  const messages = typeof body.prompt === 'string'
    ? [{ role: 'user', content: body.prompt.slice(0, 200000) }]
    : (Array.isArray(body.messages) ? body.messages : [])
        .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content)
        .slice(-40)
        .map(m => ({ role: m.role, content: m.content.slice(0, 200000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') return send(res, 400, { error: 'The last message must be from the user' });
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 6)
    .filter(i => /^image\/(png|jpeg|gif|webp)$/.test(i?.type) && typeof i.data === 'string' && i.data.length < 7_000_000);
  // A voice message: WAV from the page, about 2.6 MB of base64 for 75 seconds.
  const a = body.audio;
  const audio = a && /^audio\/(wav|x-wav|mp3|mpeg|ogg|aac|flac|aiff)$/.test(a.type) && typeof a.data === 'string' && a.data.length < 4_200_000 ? [{ type: a.type === 'audio/x-wav' ? 'audio/wav' : a.type, data: a.data }] : [];
  if (a && !audio.length) return send(res, 400, { error: 'That voice message could not be used. Please record a shorter one.' });

  const system = typeof body.system === 'string' ? body.system.slice(0, 120000) : '';
  const request = {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: toContents(messages, [...images, ...audio]),
    generationConfig: { maxOutputTokens: MAX_TOKENS, temperature: 0.8 },
    ...(body.webSearch && WEB_SEARCH ? { tools: [{ google_search: {} }] } : {})
  };
  if (env.GEMINI_THINKING_LEVEL) request.generationConfig.thinkingConfig = { thinkingLevel: env.GEMINI_THINKING_LEVEL };

  const ac = new AbortController();
  req.on('close', () => { if (!res.writableEnded) ac.abort(); });
  let upstream;
  try { upstream = await openStream(request, ac.signal); }
  catch (e) {
    if (ac.signal.aborted) return res.end();
    const status = e.code === 'daily_quota' || e.code === 'rate_limited' ? 429 : 502;
    if (e.code === 'server_error') console.error('gemini error', e.message);
    return send(res, status, { error: e.message, code: e.code });
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  const emit = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
  const sources = new Map();
  let suggestions = '', blocked = '';
  try {
    const reader = upstream.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
        const line = chunk.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
        if (!line) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        const cand = ev.candidates?.[0];
        for (const part of cand?.content?.parts || []) if (part.text && !part.thought) emit({ t: part.text });
        const gm = cand?.groundingMetadata;
        for (const c of gm?.groundingChunks || []) if (c.web?.uri) sources.set(c.web.uri, c.web.title || c.web.uri);
        if (gm?.searchEntryPoint?.renderedContent) suggestions = gm.searchEntryPoint.renderedContent;
        if (ev.promptFeedback?.blockReason) blocked = ev.promptFeedback.blockReason;
        if (cand?.finishReason === 'SAFETY' || cand?.finishReason === 'PROHIBITED_CONTENT') blocked = cand.finishReason;
      }
    }
    if (blocked) emit({ error: 'The AI did not answer this one. Please ask in another way.', code: 'refusal' });
    emit({ done: true, sources: [...sources].slice(0, 8).map(([url, title]) => ({ url, title })), suggestions });
  } catch (e) {
    if (!ac.signal.aborted) { emit({ error: 'The answer was cut off. Please try again.', code: 'server_error' }); console.error('stream error', e?.message); }
  }
  res.end();
}
