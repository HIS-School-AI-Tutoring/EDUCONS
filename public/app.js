/* EduCons: a private English tutor with a talking avatar.
   The page talks to this site's own server (/api/chat), which holds the Gemini key.
   Study materials are read in the browser and kept in this browser (IndexedDB).
   Voice out: the browser's speech voices, with the avatar's lips in time.
   Voice in: a recorded voice note (the tutor hears your pronunciation), or dictation. */
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const isAr = s => { const t = String(s).replace(/[^\p{L}]/gu, ''); return !!t && (t.match(/[\u0600-\u06FF]/g) || []).length / t.length > 0.3; };
const fmtN = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
const todayStr = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const wordsOf = s => (String(s).match(/[\p{L}\p{N}']+/gu) || []).length;
const FILLERS = /\b(u+m+|u+h+|e+r+m*|hmm+|ah+|eh+)\b/gi;

/* ---------- settings and saved state ---------- */
const DEF = { name: 'Mr. Adam', accent: 'en-US', voice: '', rate: 1, speakOn: true, voiceNotes: true, webOn: true };
let set = { ...DEF };
try { Object.assign(set, JSON.parse(localStorage.getItem('educons-settings') || '{}')); } catch {}
const saveSet = () => { try { localStorage.setItem('educons-settings', JSON.stringify(set)); } catch {} };

const FRESH = () => ({ history: [], fixes: [], level: 'intermediate', focus: 'conversation', explainLang: 'en', topic: '', stats: { voiceSec: 0, voiceWords: 0, fillers: 0 } });
let S = FRESH();
try { const saved = JSON.parse(localStorage.getItem('educons-state') || 'null'); if (saved && Array.isArray(saved.history)) S = { ...FRESH(), ...saved, stats: { ...FRESH().stats, ...(saved.stats || {}) } }; } catch {}
function saveState() {
  try {
    const history = S.history.filter(m => !m.local).slice(-60).map(({ url, ...m }) => m);
    localStorage.setItem('educons-state', JSON.stringify({ ...S, history, fixes: S.fixes.slice(-100) }));
  } catch {}
}

let cfg = { webSearch: false, accessCode: false, privacyNotice: true, ready: true };
let kb = [];                 // study materials: [{id,name,kind,chars,on,createdAt,text}]
let busy = false, muted = false, ctrl = null;

const avatar = PhotoAvatar.create($('avatar'));
const tutorName = () => (set.name || DEF.name).trim();
const stage = document.querySelector('.stage');
function status(t) { $('avState').textContent = t; }
function note(t) { $('capNote').textContent = t || ''; }

/* ---------- server calls ---------- */
const CODE_KEY = 'educons-access-code';
const code = () => { try { return localStorage.getItem(CODE_KEY) || ''; } catch { return ''; } };
let gateWait = null;
function askCode(msg) {
  $('gate').hidden = false;
  $('gateErr').textContent = msg || '';
  $('gateCode').focus();
  return (gateWait ||= new Promise(ok => {
    $('gateForm').onsubmit = e => {
      e.preventDefault();
      try { localStorage.setItem(CODE_KEY, $('gateCode').value.trim()); } catch {}
      $('gate').hidden = true; gateWait = null; ok();
    };
  }));
}
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Access-Code': code(), ...(opts.headers || {}) } });
  if (r.status === 401) { await askCode('That access code is not right. Please try again.'); return api(path, opts); }
  return r;
}
const b64 = blob => new Promise((ok, no) => {
  const fr = new FileReader();
  fr.onload = () => ok(String(fr.result).split(',')[1]);
  fr.onerror = () => no(fr.error);
  fr.readAsDataURL(blob);
});

// Asks the AI. Streams the text into onText and returns {text, sources, suggestions}.
async function ask({ system = '', messages, prompt, webSearch = false, images = [], audio = null, signal, onText }) {
  const body = { system, webSearch };
  if (prompt) body.prompt = prompt; else body.messages = messages;
  if (images.length) body.images = await Promise.all(images.map(async b => ({ type: b.type || 'image/jpeg', data: await b64(b) })));
  if (audio) body.audio = { type: audio.type || 'audio/wav', data: await b64(audio) };
  let r;
  try { r = await api('/api/chat', { method: 'POST', body: JSON.stringify(body), signal }); }
  catch (e) { if (e?.name === 'AbortError') throw e; throw { code: 'network' }; }
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw { code: e.code || 'server_error', message: e.error || `Error ${r.status}` }; }
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', text = '', sources = [], suggestions = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 2);
      if (!line.startsWith('data:')) continue;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
      if (ev.t) { text += ev.t; onText?.(text); }
      if (ev.error) throw { code: ev.code || 'server_error', message: ev.error, text };
      if (ev.done) { sources = ev.sources || []; suggestions = ev.suggestions || ''; }
    }
  }
  return { text, sources, suggestions };
}

/* ---------- materials storage (this browser) ---------- */
let dbP = null;
function idb() {
  return (dbP ||= new Promise((ok, no) => {
    if (!('indexedDB' in window)) return no(new Error('no storage'));
    const r = indexedDB.open('educons', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('materials', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
}
async function store(mode, fn) {
  const d = await idb();
  return new Promise((ok, no) => {
    const t = d.transaction('materials', mode), out = fn(t.objectStore('materials'));
    t.oncomplete = () => ok(out?.result);
    t.onerror = () => no(t.error);
  });
}
const loadKb = async () => { kb = ((await store('readonly', s => s.getAll())) || []).sort((a, b) => a.createdAt - b.createdAt); };
const putKb = it => store('readwrite', s => s.put(it)).catch(() => note('This browser could not save the file, so it will be gone after you close the page.'));
const delKb = id => store('readwrite', s => s.delete(id)).catch(() => {});

/* ---------- message rendering ---------- */
function inline(s) {
  return s.replace(/^#{1,6}\s*/, '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
}
function md(src) {
  let out = '', list = null;
  for (const l of esc(src).split('\n')) {
    const ul = l.match(/^\s*[-•*]\s+(.*)/), ol = l.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) {
      const t = ul ? 'ul' : 'ol';
      if (list !== t) { if (list) out += `</${list}>`; out += `<${t}>`; list = t; }
      out += `<li>${inline((ul || ol)[1])}</li>`;
      continue;
    }
    if (list) { out += `</${list}>`; list = null; }
    if (l.trim()) out += `<p dir="auto">${inline(l)}</p>`;
  }
  if (list) out += `</${list}>`;
  return out;
}
const ICON_SPK = '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 4V5L7 9zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>';
const KIND_LABEL = { grammar: 'Grammar', vocabulary: 'Vocabulary', 'word choice': 'Word choice', spelling: 'Spelling', pronunciation: 'Pronunciation' };
const fixHtml = f => `<div>${f.type && KIND_LABEL[f.type] ? `<span class="kind">${KIND_LABEL[f.type]}</span>` : ''}<s>${esc(f.wrong)}</s> → <ins>${esc(f.right)}</ins>${f.why ? ` <span>(${esc(f.why)})</span>` : ''}</div>`;

function renderMsg(m, live) {
  const div = document.createElement('div');
  if (m.role === 'divider') {
    div.className = 'msg divider';
    div.textContent = m.text;
  } else if (m.role === 'user') {
    div.className = 'msg me';
    fillUser(div, m);
  } else {
    div.className = 'msg ai';
    fillAssistant(div, m, live);
  }
  $('log').append(div);
  $('log').scrollTop = $('log').scrollHeight;
  return div;
}
function fillUser(div, m) {
  div.innerHTML = '';
  div.dir = 'auto';
  if (m.voice) {
    const v = document.createElement('div');
    v.className = 'voice-note';
    v.innerHTML = `<span>Voice message · ${Math.max(1, Math.round(m.secs || 0))} s</span>`;
    if (m.url) { const a = document.createElement('audio'); a.controls = true; a.src = m.url; a.preload = 'none'; v.append(a); }
    div.append(v);
    if (m.heard) { const h = document.createElement('div'); h.className = 'heard'; h.textContent = '“' + m.heard + '”'; div.append(h); }
    if (m.typed) { const t = document.createElement('div'); t.textContent = m.typed; div.append(t); }
  } else {
    div.textContent = m.text;
  }
}
function fillAssistant(div, m, live) {
  div.innerHTML = '';
  const body = document.createElement('div');
  body.className = 'body' + (live ? ' cursor' : '');
  body.innerHTML = m.err ? `<p class="err">${esc(m.err)}</p>` : md(m.text || '');
  div.append(body);
  if (m.fixes?.length) {
    const fc = document.createElement('div');
    fc.className = 'fixcard';
    fc.innerHTML = m.fixes.map(fixHtml).join('');
    div.append(fc);
  }
  if (m.fluency) {
    const fl = document.createElement('div');
    fl.className = 'fixcard';
    fl.innerHTML = `<div><span class="kind">Fluency</span>${esc(m.fluency)}</div>`;
    div.append(fl);
  }
  if (m.cites?.length) {
    const cd = document.createElement('div');
    cd.className = 'cites';
    const seen = new Set();
    for (const c of m.cites) {
      const label = c.where ? `${c.file} · ${c.where}` : c.file;
      if (seen.has(label)) continue; seen.add(label);
      const sp = document.createElement('span'); sp.textContent = label; cd.append(sp);
    }
    div.append(cd);
  }
  const src = (m.sources || []).filter(s => /^https:\/\//.test(s.url || ''));
  if (src.length) {
    const sd = document.createElement('div');
    sd.className = 'sources';
    for (const s of src.slice(0, 6)) {
      const a = document.createElement('a');
      a.href = s.url; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = s.title || new URL(s.url).hostname;
      sd.append(a);
    }
    div.append(sd);
  }
  if (m.suggestions && !live) {
    // Google asks sites that use Search grounding to show its search suggestions.
    const fr = document.createElement('iframe');
    fr.className = 'gsearch';
    fr.title = 'Google Search suggestions';
    fr.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
    fr.srcdoc = '<base target="_blank"><style>body{margin:0}</style>' + m.suggestions;
    div.append(fr);
  }
  if (!live && m.text && !m.err) {
    const meta = document.createElement('div');
    meta.className = 'meta';
    const b = document.createElement('button');
    b.className = 'replay'; b.type = 'button'; b.innerHTML = ICON_SPK + '<span>Play again</span>';
    b.onclick = () => speakAll(m.text);
    meta.append(b);
    div.append(meta);
  }
}
function welcome() {
  const w = { role: 'assistant', local: true, text: `Hi, I'm ${tutorName()}, your private English tutor at EduCons. We can chat, practise speaking, fix your grammar, learn new words, or study from your own books.\nType a message or tap the microphone and speak to me. What would you like to practise today?` };
  renderMsg(w);
}
function renderLog() {
  $('log').innerHTML = '';
  if (!S.history.length) welcome();
  S.history.forEach(m => renderMsg(m, false));
}

/* ---------- practice options ---------- */
const LEVELS = {
  beginner: ['Beginner (CEFR A1 to A2)', 'Use very short, simple sentences and the most common words. Speak slowly and clearly. Give an example for every new word.'],
  intermediate: ['Intermediate (CEFR B1)', 'Use clear everyday English with some new words, and explain new words briefly.'],
  upper: ['Upper intermediate (CEFR B2)', 'Use natural English with idioms and phrasal verbs now and then, and push for more detail and precision.'],
  advanced: ['Advanced (CEFR C1 to C2)', 'Speak like a native speaker. Focus on nuance, style, register, idioms and sounding natural.']
};
const FOCUS = {
  conversation: 'Free conversation. Chat naturally about the learner\'s life, interests and the topic. Keep the conversation going and correct mistakes as you go.',
  fluency: 'Speaking fluency. Get the learner to speak a lot, in long full answers, without long pauses. Give speaking challenges (for example "talk for one minute about…"), useful linking phrases and natural fillers, and feedback on speed and hesitation.',
  grammar: 'Grammar. Teach and practise grammar with clear rules, short examples and quick exercises, one question at a time. Correct every grammar mistake.',
  vocabulary: 'Vocabulary. Teach useful words, collocations, phrasal verbs and idioms with examples, then get the learner to use them in their own sentences.',
  pronunciation: 'Pronunciation. Give words, minimal pairs and short sentences to say aloud, ask the learner to record a voice message, and give clear feedback on sounds, word stress and intonation, with simple respellings.',
  writing: 'Writing. Correct the learner\'s texts carefully (grammar, vocabulary, spelling, punctuation, style), show an improved version, and give short writing tasks.',
  exam: 'Exam preparation (IELTS, TOEFL, Cambridge or school exams). Practise exam-style speaking and writing tasks, explain how answers are marked, and give band-style feedback.',
  materials: 'Lessons from the learner\'s own study materials. Teach, explain and quiz the learner using the uploaded materials, and say where each point comes from.'
};
const CHIPS = {
  conversation: ['Let\'s talk about my day', 'Role-play: ordering at a restaurant', 'Role-play: a job interview', 'Ask me about my hobbies', 'Let\'s talk about today\'s news'],
  fluency: ['Give me a one-minute speaking challenge', 'Ask me questions I must answer in full sentences', 'Teach me phrases to link my ideas', 'How can I stop saying "um"?'],
  grammar: ['Present perfect or past simple?', 'Give me 5 quick grammar questions', 'Check this sentence for me', 'What are my most common mistakes?'],
  vocabulary: ['Teach me 5 useful words for work', 'Phrasal verbs with "get"', 'Quiz me on new words', 'Better words than "very good"'],
  pronunciation: ['Help me with the "th" sound', 'Give me a sentence to read aloud', 'Ship or sheep: practise minimal pairs', 'Which words do Arabic speakers often mispronounce?'],
  writing: ['Correct my paragraph', 'Help me write an email', 'Give me a short writing task', 'How can I make my writing sound natural?'],
  exam: ['IELTS Speaking Part 1 practice', 'Give me an IELTS Part 2 cue card', 'How is IELTS speaking marked?', 'Give me a writing task with feedback'],
  materials: ['Summarise my material', 'Teach me the first lesson', 'Quiz me on my material', 'Explain the new words in my material']
};
function renderChips() {
  $('chips').innerHTML = (CHIPS[S.focus] || CHIPS.conversation).map(c => `<button type="button">${esc(c)}</button>`).join('');
}
$('chips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) send(b.textContent); });
function applyPractice() {
  $('level').value = S.level; $('focus').value = S.focus; $('explainLang').value = S.explainLang; $('topic').value = S.topic;
  renderChips();
}
$('level').onchange = () => { S.level = $('level').value; saveState(); };
$('focus').onchange = () => {
  S.focus = $('focus').value; renderChips(); saveState();
  if (S.focus === 'materials' && !kb.some(x => x.on)) { note('Add your PDF, Word, PowerPoint or text files first.'); openDrawer('lib'); }
};
$('explainLang').onchange = () => { S.explainLang = $('explainLang').value; saveState(); };
$('topic').oninput = () => { S.topic = $('topic').value.slice(0, 200); saveState(); };

function renderFixes() {
  const list = S.fixes.slice(-40).reverse();
  $('fixList').innerHTML = list.map(f => `<li>${f.type && KIND_LABEL[f.type] ? `<span class="kind">${KIND_LABEL[f.type]}</span>` : ''}<s>${esc(f.wrong)}</s> → <ins>${esc(f.right)}</ins>${f.why ? `<br><small>${esc(f.why)}</small>` : ''}</li>`).join('') || '<li>No corrections yet. Keep talking!</li>';
  $('fixCount').textContent = S.fixes.length;
  $('reviewFixes').hidden = !S.fixes.length;
  renderStats();
}
function renderStats() {
  const st = S.stats;
  $('stWpm').textContent = st.voiceSec >= 3 ? Math.round(st.voiceWords / (st.voiceSec / 60)) : '–';
  $('stSpoken').textContent = fmtN(st.voiceWords);
  $('stFillers').textContent = st.fillers;
  $('stFixes').textContent = S.fixes.length;
}
$('reviewFixes').onclick = () => send('Let\'s practise my recent mistakes. Quiz me on them one at a time.');

/* ---------- finding the right parts of the materials ---------- */
const STOP = new Set('the a an of to in and or is are was were be for on with that this it as at by from what how why me my i you your can do does did please about some'.split(' '));
const toks = s => String(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1 && !STOP.has(w));
const chunkCache = new Map();
function chunksOf(item) {
  if (chunkCache.has(item.id)) return chunkCache.get(item.id);
  const out = [];
  let buf = '';
  for (const para of item.text.split(/\n{2,}/)) {
    if (buf && buf.length + para.length > 1400) { out.push(buf); buf = ''; }
    buf += (buf ? '\n\n' : '') + para;
    while (buf.length > 2200) { out.push(buf.slice(0, 1400)); buf = buf.slice(1400); }
  }
  if (buf) out.push(buf);
  let where = '';
  const res = out.map((text, i) => {
    const before = where;
    const marks = text.match(/\[(Page|Slide)[^\]]*\]/g);
    if (marks) where = marks[marks.length - 1].slice(1, -1);
    return { item, i, text, where: /^\s*\[(Page|Slide)/.test(text) ? '' : before, tf: toks(text).reduce((m, w) => m.set(w, (m.get(w) || 0) + 1), new Map()) };
  });
  chunkCache.set(item.id, res);
  return res;
}
function context(query, items, budget) {
  items = items.filter(it => it.text);
  if (!items.length) return '';
  const total = items.reduce((n, it) => n + it.text.length, 0);
  if (total <= budget) return items.map(it => `### FILE: ${it.name}\n${it.text}`).join('\n\n');
  const all = items.flatMap(chunksOf);
  const q = [...new Set(toks(query))];
  const df = new Map(q.map(w => [w, all.filter(c => c.tf.has(w)).length]));
  for (const c of all) c.score = q.reduce((s, w) => s + (c.tf.get(w) ? (1 + Math.log(c.tf.get(w))) * Math.log(1 + all.length / (df.get(w) || 1)) : 0), 0);
  let picked = all.filter(c => c.score > 0).sort((a, b) => b.score - a.score);
  if (picked.length < 4) {
    const byFile = items.map(chunksOf);
    for (let i = 0; picked.length < 40 && byFile.some(f => f[i]); i++) byFile.forEach(f => { if (f[i] && !picked.includes(f[i])) picked.push(f[i]); });
  }
  const chosen = [];
  let used = 0;
  for (const c of picked) { if (used + c.text.length > budget) continue; chosen.push(c); used += c.text.length; }
  chosen.sort((a, b) => items.indexOf(a.item) - items.indexOf(b.item) || a.i - b.i);
  let out = '', last = null;
  for (const c of chosen) { if (c.item !== last) { out += `\n\n### FILE: ${c.item.name} (excerpts)\n`; last = c.item; } out += (c.where ? `[${c.where}, continued]\n` : '') + c.text + '\n…\n'; }
  return out.trim();
}

/* ---------- the tutor's instructions ---------- */
function systemPrompt(query, voice) {
  const [levelName, levelHow] = LEVELS[S.level] || LEVELS.intermediate;
  const mats = kb.filter(x => x.on);
  const ctx = mats.length ? context(query, mats, S.focus === 'materials' ? 40000 : 24000) : '';
  const recent = S.fixes.slice(-12).map(f => `- ${f.wrong} → ${f.right}`).join('\n');
  const st = S.stats;
  return `You are ${tutorName()}, a warm, patient and encouraging private English tutor on EduCons. You teach one learner at a time, usually an Arabic speaker from Egypt (a teenager or an adult). You speak through a talking avatar, so everything you write is also read aloud.
Today is ${todayStr()}.

THE LEARNER
- Level: ${levelName}. ${levelHow}
- Today's practice: ${FOCUS[S.focus] || FOCUS.conversation}${S.topic ? `\n- Topic or situation the learner chose: ${S.topic}` : ''}

HOW TO TEACH
- Speak English at the learner's level. Be friendly and human, like a real tutor in a one-to-one lesson.
- Correct mistakes in the learner's LATEST message: put each real mistake (grammar, vocabulary, word choice, spelling, pronunciation) in "fixes", the most important first, at most 5. In casual chat, ignore missing capital letters and punctuation unless the practice is writing. Never invent mistakes. If the message is correct, "fixes" is [] and you can praise one thing they did well.
- In your spoken reply, mention only the most important fix, in one natural, friendly sentence (for example: "Quick tip: we say 'I went', not 'I goed'."), then carry on. The full list of fixes appears on the screen as a card, so don't read them all out.
- ${S.explainLang === 'ar' ? 'When a correction or grammar point is hard for the learner, add ONE short explanation in simple Egyptian Arabic on its own line, then go back to English. Everything else stays in English.' : 'Use English only, never Arabic. If the learner writes in Arabic, answer in English and help them say it in English.'}
- Conversation and fluency: keep the conversation going. End most replies with one open question that needs a full answer. If the learner answers with only a few words, ask them to say more, or give a short model answer and ask them to try. Offer a useful natural phrase or collocation when it fits. Every few turns, give one short fluency tip (linking ideas, avoiding long pauses, using "well…" or "let me think…" instead of "um").
- Keep replies short so they sound natural when spoken: 2 to 5 sentences in conversation. Lessons, explanations and quizzes can use a short list, but stay under about 180 words. No tables, headings or emoji.
- Role-plays: play your part naturally and stay in character, and still put the learner's mistakes in "fixes".
- Quizzes and exercises: one question at a time, then wait for the answer and mark it.

VOICE MESSAGES
${voice ? 'The learner\'s latest message is an audio recording. ' : ''}When the latest message has an audio recording attached, listen carefully. Write exactly what the learner said in "heard", including hesitations like "um" and repeated words. Judge pronunciation: for each word that was clearly mispronounced (not just an accent), add a fix with "type":"pronunciation", "wrong" = the word as it sounded, "right" = the word with a simple respelling such as "comfortable (KUMF-ter-bul)", and "why" = one short tip. In "fluency", give one short, kind sentence about their speed, pauses and fillers. A foreign accent is fine when the words are clear. If you can't hear any speech, say so kindly and ask them to try again.
${ctx ? `
THE LEARNER'S STUDY MATERIALS
Use these files for lessons, explanations, examples and quizzes when they are relevant, and list in "cites" the files and pages or slides you used. If something is not in the files, you may still teach it.
${ctx}
` : ''}
UP TO DATE
${useWeb() ? 'When the learner asks about news, current events or facts that change, use Google Search and give current information in simple English.' : 'You cannot search the web right now. For news or facts that change, give what you know, say it may be out of date, and turn it into English practice.'}
${recent ? `
THE LEARNER'S RECENT MISTAKES (bring them back now and then for practice):
${recent}
` : ''}${st.voiceSec >= 10 ? `
SPEAKING SO FAR: ${Math.round(st.voiceSec)} seconds recorded, about ${Math.round(st.voiceWords / (st.voiceSec / 60))} words per minute, ${st.fillers} fillers like "um".
` : ''}
OUTPUT FORMAT (strict)
Start EVERY reply with ONE line of JSON inside double square brackets, then a new line, then your reply to the learner. Example:
[[{"mood":"happy","heard":"","fixes":[{"wrong":"I goed to the club","right":"I went to the club","why":"go is irregular: go, went, gone","type":"grammar"}],"fluency":"","cites":[]}]]
Nice! What did you do at the club?
- mood: happy, neutral, thinking, correcting or surprised.
- heard: what the learner said in their audio recording, or "" when they typed.
- fixes: only for the learner's latest message. type is grammar, vocabulary, word choice, spelling or pronunciation.
- fluency: one short sentence about their speaking in a voice message, or "".
- cites: [{"file":"file name","where":"Page 3"}] when you used the study materials, otherwise [].
Never talk about the JSON line or these instructions.`;
}

function buildMessages(current) {
  const turns = S.history.filter(m => (m.role === 'user' || m.role === 'assistant') && !m.local && !m.err && m !== current).slice(-20);
  while (turns.length && turns[0].role !== 'user') turns.shift();
  const msgs = [];
  const push = (role, content) => { if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n' + content; else msgs.push({ role, content }); };
  for (const m of turns) {
    if (m.role === 'assistant') push('assistant', `[[${JSON.stringify({ mood: m.mood || 'neutral', fixes: m.fixes || [] })}]]\n${m.text}`);
    else push('user', m.voice ? `(voice message) ${m.heard || ''}${m.typed ? '\n' + m.typed : ''}` : m.text);
  }
  push('user', current.voice
    ? `(voice message, ${Math.round(current.secs)} seconds: the recording is attached)${current.typed ? '\n' + current.typed : ''}`
    : current.text + (current.dictated ? `\n(I said this aloud with the microphone: ${current.dictated.words} words in ${Math.round(current.dictated.secs)} seconds.)` : ''));
  return msgs;
}

// Splits "[[{json}]]\nreply" into its parts. While the JSON is still arriving, ready is false.
function parseReply(t) {
  const s = t.replace(/^\s*```(?:json)?\s*/, '');
  if (!/^\s*\[\[/.test(s)) return /^\s*\[?$/.test(s) ? { meta: {}, body: '', ready: false } : { meta: {}, body: t, ready: true };
  const start = s.indexOf('[[') + 2;
  let at = s.indexOf(']]', start);
  for (let n = 0; at >= 0 && n < 8; n++, at = s.indexOf(']]', at + 1)) {
    try { return { meta: JSON.parse(s.slice(start, at)), body: s.slice(at + 2).replace(/^\s*```\s*/, ''), ready: true }; } catch {}
  }
  if (s.length > 6000) return { meta: {}, body: s, ready: true };
  return { meta: {}, body: '', ready: false };
}

/* ---------- speaking (the browser's voices) ---------- */
const SP = { done: 0 };
function cleanSpeech(s) {
  return s.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/\*\*|__|`|^#+\s*/gm, '').replace(/(^|\s)\*([^*]+)\*/g, '$1$2')
    .replace(/^\s*[-•*]\s+/gm, '').replace(/→/g, ', ').replace(/\p{Extended_Pictographic}/gu, '').replace(/[ \t]{2,}/g, ' ').trim();
}
function splitLines(text) {
  // One sentence per utterance: each start is reported, which keeps the lips in time.
  const out = [];
  for (let p of cleanSpeech(text).split(/\n+/)) {
    p = p.trim(); if (!p) continue;
    const sentences = p.match(/[^.!?؟…]+(?:[.!?؟…]+["')\]]?|$)\s*/g) || [p];
    let buf = '';
    for (const sn of sentences) {
      if (buf && buf.length + sn.length > 110) { out.push(buf.trim()); buf = ''; }
      buf += sn;
      while (buf.length > 220) { const cut = Math.max(buf.lastIndexOf(' ', 200), 100); out.push(buf.slice(0, cut).trim()); buf = buf.slice(cut); }
    }
    if (buf.trim()) out.push(buf.trim());
  }
  return out;
}
const canSpeak = () => set.speakOn && !muted && 'speechSynthesis' in window;
const MALE = /(andrew|guy|ryan|brian|christopher|eric|davis|roger|steffan|thomas|arthur|daniel|alex|aaron|fred|male)/i;
function englishVoices() {
  return ('speechSynthesis' in window ? speechSynthesis.getVoices() : []).filter(v => /^en[-_]/i.test(v.lang));
}
function pickVoice(ar) {
  const vs = speechSynthesis.getVoices();
  if (ar) return vs.find(v => /^ar[-_]EG/i.test(v.lang)) || vs.find(v => /^ar/i.test(v.lang));
  const en = englishVoices();
  const chosen = set.voice && en.find(v => v.name === set.voice);
  if (chosen) return chosen;
  const acc = en.filter(v => v.lang.replace('_', '-').toLowerCase() === set.accent.toLowerCase());
  const pool = acc.length ? acc : en;
  const score = v => (/natural|online|neural|google/i.test(v.name) ? 2 : 0) + (MALE.test(v.name) ? 1 : 0);
  return pool.slice().sort((a, b) => score(b) - score(a))[0];
}
function queueSpeech(lines) {
  if (!lines.length || !('speechSynthesis' in window)) return;
  for (const text of lines) {
    const u = new SpeechSynthesisUtterance(text);
    const ar = isAr(text);
    u.lang = ar ? 'ar-EG' : set.accent;
    u.rate = set.rate;
    const v = pickVoice(ar);
    if (v) u.voice = v;
    let t0 = 0;
    u.onstart = () => { t0 = performance.now(); avatar.line(text, set.rate); avatar.talk(true); status('Speaking…'); $('stopVoice').hidden = false; };
    u.onboundary = e => { if (e.name !== 'sentence') avatar.charAt(e.charIndex); };
    u.onend = u.onerror = () => { avatar.lineEnded(performance.now() - t0); if (!speechSynthesis.speaking && !speechSynthesis.pending) onIdle(); };
    speechSynthesis.speak(u);
  }
}
function feedSpeech(body, final) {
  if (!canSpeak()) return;
  const rest = body.slice(SP.done);
  let cut = -1;
  if (final) cut = rest.length;
  else {
    const re = /[.!?؟…:]["')\]]?\s|\n/g;
    let m; while ((m = re.exec(rest))) cut = m.index + m[0].length;
    if (cut < 40) cut = -1;
  }
  if (cut <= 0) return;
  queueSpeech(splitLines(rest.slice(0, cut)));
  SP.done += cut;
}
function stopSpeaking() {
  try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch {}
  SP.done = 0;
  onIdle();
}
function speakAll(text) {
  stopSpeaking();
  if (muted) toggleMute();
  if (!('speechSynthesis' in window)) { note('This browser cannot speak aloud. Try Chrome, Edge or Safari.'); return; }
  queueSpeech(splitLines(text));
}
function onIdle() {
  avatar.talk(false);
  $('stopVoice').hidden = true;
  if (!busy) status(recording ? 'Listening…' : 'Ready');
}
function toggleMute() {
  muted = !muted;
  $('muteBtn').setAttribute('aria-pressed', String(muted));
  $('muteBtn').textContent = muted ? 'Unmute' : 'Mute';
  if (muted) stopSpeaking();
}
$('stopVoice').onclick = stopSpeaking;
$('muteBtn').onclick = toggleMute;

/* ---------- sending ---------- */
const ERRS = {
  rate_limited: 'Lots of learners are asking at the same time. Please wait a minute and try again.',
  bad_code: 'The access code is not right.',
  network: 'No connection to the server. Check your internet and try again.',
  refusal: 'I can\'t answer that one. Let\'s get back to your English!'
};
const useWeb = () => set.webOn && cfg.webSearch && S.focus !== 'materials';

// textIn: what the learner typed or said. voice: {blob, secs, url} for a voice note.
async function send(textIn, voice) {
  const text = String(textIn ?? $('msg').value).trim();
  if ((!text && !voice) || busy) return;
  stopSpeaking();
  $('msg').value = ''; autosize();
  const u = voice
    ? { role: 'user', voice: true, secs: voice.secs, url: voice.url, typed: text, heard: '', text: '(voice message)' }
    : { role: 'user', text, ...(dictation && dictation.text === text ? { dictated: { words: wordsOf(text), secs: dictation.secs } } : {}) };
  dictation = null;
  S.history.push(u);
  const uel = renderMsg(u);
  const a = { role: 'assistant', text: '', fixes: [], sources: [], mood: 'thinking' };
  const el = renderMsg(a, true);
  busy = true; $('sendBtn').disabled = true; $('micBtn').disabled = true;
  stage.classList.add('thinking'); avatar.setMood('thinking'); status('Thinking…');
  SP.done = 0;
  ctrl = new AbortController();
  const update = (t, final) => {
    const r = parseReply(t);
    if (!r.ready) return;
    const meta = r.meta || {};
    if (meta.mood) { a.mood = String(meta.mood); avatar.setMood(a.mood); }
    if (Array.isArray(meta.cites)) a.cites = meta.cites.filter(c => c && c.file).slice(0, 8).map(c => ({ file: String(c.file).slice(0, 120), where: String(c.where || '').slice(0, 40) }));
    if (Array.isArray(meta.fixes)) a.fixes = meta.fixes.filter(f => f && f.wrong && f.right).slice(0, 6).map(f => ({ wrong: String(f.wrong).slice(0, 200), right: String(f.right).slice(0, 200), why: String(f.why || '').slice(0, 300), type: String(f.type || '').toLowerCase() }));
    if (typeof meta.fluency === 'string') a.fluency = meta.fluency.slice(0, 300);
    if (u.voice && typeof meta.heard === 'string' && meta.heard.trim() && !u.heard) { u.heard = meta.heard.trim().slice(0, 3000); fillUser(uel, u); }
    a.text = r.body.trim();
    if (a.text) stage.classList.remove('thinking');
    fillAssistant(el, a, !final);
    $('log').scrollTop = $('log').scrollHeight;
    feedSpeech(r.body, final);
  };
  try {
    const query = `${text} ${(S.history.filter(m => m.role === 'assistant').pop()?.text || '').slice(0, 300)}`;
    const res = await ask({
      system: systemPrompt(query, !!voice),
      messages: buildMessages(u),
      webSearch: useWeb(),
      audio: voice?.blob || null,
      signal: ctrl.signal,
      onText: t => update(t, false)
    });
    update(res.text || '', true);
    a.sources = res.sources || [];
    a.suggestions = typeof res.suggestions === 'string' ? res.suggestions : '';
    if (!a.text) throw { message: 'The reply came back empty. Please try again.' };
    if (a.fixes.length) { S.fixes.push(...a.fixes); }
    countSpeech(u);
    renderFixes();
    fillAssistant(el, a, false);
    S.history.push(a);
    if (!canSpeak()) setTimeout(() => avatar.setMood('neutral'), 2500);
  } catch (e) {
    if (e?.name === 'AbortError') a.err = 'Stopped.';
    else a.err = ERRS[e?.code] || e?.message || 'Something went wrong. Please try again.';
    if (voice) u.heard = u.heard || '';
    fillAssistant(el, a, false);
    avatar.setMood('neutral');
  } finally {
    busy = false; ctrl = null; $('sendBtn').disabled = false; $('micBtn').disabled = false;
    stage.classList.remove('thinking');
    if (!(canSpeak() && speechSynthesis.speaking)) onIdle();
    saveState();
  }
}
// Adds a spoken message to the fluency numbers.
function countSpeech(u) {
  let words = 0, secs = 0, said = '';
  if (u.voice && u.heard) { said = u.heard; words = wordsOf(said); secs = u.secs; }
  else if (u.dictated) { said = u.text; words = u.dictated.words; secs = u.dictated.secs; }
  if (!words || secs < 1) return;
  S.stats.voiceSec += secs;
  S.stats.voiceWords += words;
  S.stats.fillers += (said.match(FILLERS) || []).length;
}

$('composer').addEventListener('submit', e => { e.preventDefault(); send(); });
$('msg').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
function autosize() { const t = $('msg'); t.style.height = 'auto'; t.style.height = Math.min(160, t.scrollHeight) + 'px'; }
$('msg').addEventListener('input', autosize);

/* ---------- voice in: voice notes, or dictation ---------- */
const MAX_REC = 75; // seconds per voice note
let recording = false, rec = null, dictation = null;
const canRecord = () => !!(window.MediaRecorder && navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext) && window.OfflineAudioContext);

// Turns any recording into 16 kHz mono WAV, which Gemini reads in every browser.
async function toWav(blob) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  const buf = await blob.arrayBuffer();
  // Older Safari only has the callback form of decodeAudioData.
  const audio = await new Promise((ok, no) => { const p = ac.decodeAudioData(buf, ok, no); if (p?.then) p.then(ok, no); });
  try { ac.close(); } catch {}
  const rate = 16000, len = Math.max(1, Math.ceil(audio.duration * rate));
  const off = new OfflineAudioContext(1, len, rate);
  const src = off.createBufferSource(); src.buffer = audio; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  let peak = 0;
  for (let i = 0; i < pcm.length; i += 8) peak = Math.max(peak, Math.abs(pcm[i]));
  const dv = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const v = Math.max(-1, Math.min(1, pcm[i])); dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
  return { blob: new Blob([dv], { type: 'audio/wav' }), secs: audio.duration, peak };
}

function setRecording(on) {
  recording = on;
  $('micBtn').setAttribute('aria-pressed', String(on));
  $('micBtn').setAttribute('aria-label', on ? 'Stop and send' : 'Record a voice message');
  if (on) { avatar.setMood('listening'); status('Listening…'); }
  else if (!busy) { avatar.setMood('neutral'); onIdle(); }
}
async function startVoiceNote() {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { note('The microphone is blocked. Allow it in the browser (the lock icon next to the address), or type instead.'); return; }
  const chunks = [];
  let mr;
  try { mr = new MediaRecorder(stream); } catch { stream.getTracks().forEach(t => t.stop()); startDictation(); return; }
  const t0 = performance.now();
  const tick = () => {
    const s = (performance.now() - t0) / 1000;
    $('recTime').textContent = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    if (s >= MAX_REC) finish(true);
  };
  const timer = setInterval(tick, 250);
  let sendIt = false;
  const finish = go => { if (mr.state === 'inactive') return; sendIt = go; mr.stop(); };
  mr.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
  mr.onstop = async () => {
    clearInterval(timer);
    stream.getTracks().forEach(t => t.stop());
    $('recBar').hidden = true; rec = null; setRecording(false);
    if (!sendIt) return;
    const raw = new Blob(chunks, { type: mr.mimeType || chunks[0]?.type || 'audio/webm' });
    status('Preparing your voice message…');
    try {
      const wav = await toWav(raw);
      if (wav.secs < 0.7) { note('That was very short. Hold the conversation a little longer, then tap the microphone again.'); return onIdle(); }
      if (wav.peak < 0.01) { note('I couldn\'t hear anything. Check that the right microphone is on and try again.'); return onIdle(); }
      note('');
      send($('msg').value, { blob: wav.blob, secs: wav.secs, url: URL.createObjectURL(wav.blob) });
    } catch {
      note('This browser could not prepare the voice message. I\'ll type what you say instead next time.');
      set.voiceNotes = false; saveSet(); applySettings(); onIdle();
    }
  };
  rec = { finish };
  mr.start(250);
  $('recTime').textContent = '0:00';
  $('recBar').hidden = false;
  setRecording(true);
}
$('recCancel').onclick = () => rec?.finish(false);

function startDictation() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { note('Voice input is not available in this browser. Try Chrome or Edge, or type your message.'); return; }
  const r = new SR();
  r.lang = set.accent;
  r.interimResults = true;
  r.continuous = false;
  const base = $('msg').value ? $('msg').value.trim() + ' ' : '';
  let fin = '';
  const t0 = performance.now();
  r.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) fin += e.results[i][0].transcript + ' ';
      else interim += e.results[i][0].transcript;
    }
    $('msg').value = base + fin + interim; autosize();
  };
  r.onerror = e => { if (e.error === 'not-allowed' || e.error === 'audio-capture') note('The microphone is blocked. Allow it in the browser, or type instead.'); };
  r.onend = () => {
    rec = null; setRecording(false);
    const said = fin.trim();
    if (!said) return;
    const text = (base + said).trim();
    dictation = { text, secs: (performance.now() - t0) / 1000 };
    send(text);
  };
  rec = { finish: () => { try { r.stop(); } catch {} } };
  try { r.start(); setRecording(true); } catch { rec = null; note('The microphone is not available right now.'); }
}
$('micBtn').onclick = () => {
  if (recording) { rec?.finish(true); return; }
  if (busy) return;
  stopSpeaking();
  if (set.voiceNotes && canRecord()) startVoiceNote(); else startDictation();
};

/* ---------- study materials ---------- */
const readBuf = f => f.arrayBuffer ? f.arrayBuffer() : new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsArrayBuffer(f); });
const KIND_NAME = { pdf: 'PDF', word: 'Word', pptx: 'PowerPoint', text: 'Text' };
function job(name) {
  const d = document.createElement('div');
  d.className = 'job';
  d.innerHTML = '<b></b><span></span><div class="bar"><i></i></div>';
  d.querySelector('b').textContent = name;
  $('jobs').prepend(d);
  return {
    say(t) { d.querySelector('span').textContent = t; },
    pct(p) { d.querySelector('i').style.width = Math.round(p * 100) + '%'; },
    fail(t) { d.classList.add('err'); d.querySelector('span').textContent = t; d.querySelector('.bar')?.remove(); },
    done(t) { d.querySelector('span').textContent = t; d.querySelector('i').style.width = '100%'; setTimeout(() => d.remove(), 6000); }
  };
}
// Scanned PDFs have pictures of pages, not text: the AI reads the pictures.
async function readScanned(it, j) {
  const max = Math.min(it.pages, 40), parts = [];
  for (let p = 1; p <= max; p += 3) {
    const to = Math.min(p + 2, max);
    j.say(`Scanned file: reading pages ${p} to ${to} of ${max}…`);
    const imgs = await Parsers.pdfPageImages(it.doc, p, to);
    const r = await ask({ prompt: `These images are pages ${p} to ${to} of "${it.name}". Transcribe ALL the text exactly as written. Keep headings, numbered questions and lists; write tables as rows separated by " | ". Start each page with [Page N]. If a page is mostly a picture, describe it briefly for an English teacher. Output only the transcription.`, images: imgs });
    parts.push(r.text || '');
    j.pct(0.6 + 0.4 * to / max);
  }
  return { text: parts.join('\n\n'), note: it.pages > max ? `read the first ${max} of ${it.pages} pages` : '' };
}
async function addFiles(files) {
  let added = 0;
  for (const f of files) {
    const j = job(f.name);
    try {
      if (!Parsers.MATERIAL.has(Parsers.kindOf(f.name))) throw new Error('EduCons takes PDF, Word (.docx), PowerPoint (.pptx) and text (.txt) files.');
      if (f.size > 60 * 1024 * 1024) throw new Error('The file is larger than 60 MB.');
      j.say('Reading the file…');
      const [it] = await Parsers.read(f.name, await readBuf(f), p => j.pct(p * 0.6));
      let text = it.text || '', extra = '';
      if (it.scanned) ({ text, note: extra } = await readScanned(it, j));
      text = Parsers.tidy(text);
      if (!text) throw new Error('No readable text was found in this file.');
      const item = { id: rid(), name: f.name, kind: it.kind, chars: text.length, on: true, createdAt: Date.now(), text };
      kb.push(item); renderKb();
      await putKb(item);
      added++;
      j.done(`Added: ${fmtN(text.length)} characters${extra ? ' · ' + extra : ''}`);
    } catch (e) {
      j.fail(e?.message || ERRS[e?.code] || 'Could not read this file.');
    }
  }
  return added;
}
function renderKb() {
  $('kbList').innerHTML = kb.length ? kb.map(it => `
    <li>
      <input type="checkbox" data-on="${esc(it.id)}" ${it.on ? 'checked' : ''} aria-label="Use ${esc(it.name)} in lessons">
      <div class="grow"><b dir="auto">${esc(it.name)}</b><small>${esc(KIND_NAME[it.kind] || it.kind)} · ${fmtN(it.chars || 0)} characters</small></div>
      <button type="button" data-del="${esc(it.id)}" aria-label="Delete ${esc(it.name)}">Delete</button>
    </li>`).join('') : '<li><small>No files yet. Add your English books, worksheets, slides or notes.</small></li>';
  const on = kb.filter(x => x.on).length;
  $('kbTotals').textContent = kb.length ? `(${on} of ${kb.length} in use)` : '';
  $('libCount').textContent = kb.length || '';
}
$('kbList').addEventListener('change', e => {
  const it = kb.find(x => x.id === e.target.dataset.on); if (!it) return;
  it.on = e.target.checked; renderKb(); putKb(it);
});
$('kbList').addEventListener('click', e => {
  const id = e.target.dataset?.del; if (!id) return;
  kb = kb.filter(x => x.id !== id); chunkCache.delete(id); renderKb(); delKb(id);
});
$('fileInput').accept = Parsers.ACCEPT;
$('fileInput').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); });
const drop = $('drop');
['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => addFiles([...e.dataTransfer.files]));
$('attachBtn').onclick = () => $('attachInput').click();
$('attachInput').accept = Parsers.ACCEPT;
$('attachInput').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  openDrawer('lib');
  const n = await addFiles(files);
  if (n) {
    closeDrawers();
    const d = { role: 'divider', text: `Added ${files.length === 1 ? `"${files[0].name}"` : n + ' files'} to your materials. Ask me to teach or quiz you from ${n === 1 ? 'it' : 'them'}.` };
    S.history.push(d); renderMsg(d); saveState();
    if (S.focus !== 'materials') { S.focus = 'materials'; applyPractice(); saveState(); }
  }
});

/* ---------- drawers and settings ---------- */
function openDrawer(id) { closeDrawers(); $(id).hidden = false; $('scrim').hidden = false; $(id).querySelector('[data-close]').focus(); }
function closeDrawers() { $('lib').hidden = true; $('settings').hidden = true; $('scrim').hidden = true; }
$('openLib').onclick = () => openDrawer('lib');
$('openSet').onclick = () => openDrawer('settings');
$('scrim').onclick = closeDrawers;
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = closeDrawers; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawers(); });

function fillVoices() {
  const vs = englishVoices();
  $('voice').innerHTML = '<option value="">Automatic</option>' + vs.map(v => `<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`).join('');
  $('voice').value = vs.some(v => v.name === set.voice) ? set.voice : '';
}
function applySettings() {
  $('tutorName').value = set.name; $('avName').textContent = tutorName();
  $('accent').value = set.accent; $('rate').value = set.rate; $('rateOut').textContent = (+set.rate).toFixed(1);
  $('speakOn').checked = set.speakOn; $('voiceNotes').checked = set.voiceNotes; $('webOn').checked = set.webOn;
  $('webOn').disabled = !cfg.webSearch;
  fillVoices();
}
$('tutorName').oninput = () => { set.name = $('tutorName').value.slice(0, 40); $('avName').textContent = tutorName(); saveSet(); };
$('accent').onchange = () => { set.accent = $('accent').value; set.voice = ''; saveSet(); fillVoices(); };
$('voice').onchange = () => { set.voice = $('voice').value; saveSet(); speakAll('Hello! This is my voice.'); };
$('rate').oninput = () => { set.rate = +$('rate').value; $('rateOut').textContent = set.rate.toFixed(1); saveSet(); };
$('speakOn').onchange = () => { set.speakOn = $('speakOn').checked; saveSet(); if (!set.speakOn) stopSpeaking(); };
$('voiceNotes').onchange = () => { set.voiceNotes = $('voiceNotes').checked; saveSet(); };
$('webOn').onchange = () => { set.webOn = $('webOn').checked; saveSet(); };
if ('speechSynthesis' in window) speechSynthesis.addEventListener?.('voiceschanged', fillVoices);

function newLesson() {
  ctrl?.abort(); stopSpeaking();
  S.history = []; saveState(); renderLog();
}
$('newBtn').onclick = newLesson;
$('clearAll').onclick = () => {
  if (!confirm('Clear this conversation, your corrections and your speaking numbers? Your study materials stay.')) return;
  const keep = { level: S.level, focus: S.focus, explainLang: S.explainLang, topic: S.topic };
  S = { ...FRESH(), ...keep }; saveState(); renderLog(); renderFixes(); closeDrawers();
};

/* ---------- start ---------- */
async function start() {
  applySettings(); applyPractice(); renderLog(); renderFixes(); renderKb();
  avatar.setMood('happy'); setTimeout(() => avatar.setMood('neutral'), 2500);
  try { await loadKb(); renderKb(); } catch { note('This browser cannot keep files between visits, so add them again next time.'); }
  try {
    cfg = { ...cfg, ...(await (await fetch('/api/config')).json()) };
  } catch { note('Could not reach the EduCons server.'); }
  applySettings();
  $('privacyNote').hidden = !cfg.privacyNotice;
  if (cfg.ready === false) note('The server has no Gemini key yet. Add GEMINI_API_KEY in the hosting settings, then redeploy.');
  if (cfg.accessCode && !code()) askCode();
  if (!canRecord() && !(window.SpeechRecognition || window.webkitSpeechRecognition)) $('micBtn').title = 'Voice input is not available in this browser';
}
start();
