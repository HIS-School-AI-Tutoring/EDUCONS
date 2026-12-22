# EduCons · Your Private English Tutor

A talking private English tutor website. The avatar answers in text and voice at the same time, corrects your mistakes (grammar, vocabulary, spelling and pronunciation), builds your speaking fluency and conversation, and teaches from your own PDF, Word, PowerPoint and text files. It runs on Google's free Gemini API, with Google Search for up-to-date answers.

## What's inside

| Path | What it is |
| --- | --- |
| `public/` | The website: page, styles, avatar, lip-sync and file readers |
| `api/chat.js`, `api/config.js` | The two server routes Vercel runs |
| `server/handlers.js` | Server code: keeps the Gemini key on the server and streams replies |
| `local-server.js` | Only for running on your own computer (`npm start`). Vercel ignores it |
| `vercel.json` | Tells Vercel the site is in `public/` and the functions are in `api/` |
| `.env.example` | The list of settings. Copy to `.env` on your computer only |

There are no npm packages to install.

## Put it online (GitHub + Vercel)

1. Get a free key at https://aistudio.google.com/apikey
2. Upload everything in this folder to a GitHub repository (the files, not the folder around them). Do **not** upload a `.env` file.
3. In Vercel: **Add New → Project**, import the repository, Framework Preset **Other**, leave Build and Output settings empty.
4. In **Settings → Environment Variables** add `GEMINI_API_KEY` with your key. Optional: `ACCESS_CODE`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`.
5. Deploy (or **Deployments → … → Redeploy** after changing a variable).

## Run on your computer

Node.js 20.12 or newer:

```
cp .env.example .env      # then put your key after GEMINI_API_KEY=
npm start                 # open http://localhost:3000
```

## Settings (environment variables)

| Name | Needed | What it does |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes | Your Gemini key. It stays on the server and never reaches the browser |
| `ACCESS_CODE` | No | A code learners type before they can use the site |
| `GEMINI_MODEL` | No | Main model. Default `gemini-3.8-flash` |
| `GEMINI_FALLBACK_MODEL` | No | Used when the main model's free daily limit runs out. Default `gemini-3.5-flash-lite`, or `none` |
| `WEB_SEARCH` | No | `off` turns off Google Search |
| `RATE_LIMIT_PER_10_MIN` | No | Messages per person per 10 minutes. Default 40 |
| `PRIVACY_NOTICE` | No | `off` hides the note that Google's free tier may use messages |

## Notes

- Voice notes: the browser records the learner, turns the recording into a small WAV file and sends it with the message, so the tutor hears the pronunciation. Up to 75 seconds per message. If a browser can't record, the microphone types what the learner says instead (best in Chrome or Edge).
- The tutor's voice is the browser's own voice. Microsoft Edge and Chrome have the most natural English voices; pick one in Settings.
- Study materials are read inside the browser and kept in that browser only. Scanned PDFs are read page by page with Gemini (first 40 pages).
- On Google's free tier, Google may use messages to improve its products. For private data, turn on billing for the key in Google AI Studio.

---

# EduCons بالعربي

موقع مدرس English خاص بأفاتار بيتكلم. بيرد بالكتابة والصوت مع بعض، ويصحح أخطاءك في الجرامر والكلمات والإملاء والنطق، ويدربك على الطلاقة والمحادثة، ويشرحلك من ملفاتك PDF و Word و PowerPoint و Text. شغال على Gemini المجاني من جوجل، وبيدور في جوجل لما تسأل عن حاجة جديدة.

## الرفع على GitHub و Vercel

1. خد مفتاح مجاني من https://aistudio.google.com/apikey
2. ارفع كل الملفات اللي جوه الفولدر ده على GitHub (الملفات نفسها مش الفولدر اللي حواليها). مترفعش ملف `.env` أبداً.
3. في Vercel اعمل Import للمستودع، واختار Framework Preset: **Other**، وسيب إعدادات الـ Build فاضية.
4. في **Settings → Environment Variables** ضيف `GEMINI_API_KEY` وحط المفتاح.
5. اعمل Deploy، ولو غيرت أي متغير اعمل Redeploy.

## التشغيل على جهازك

انسخ `.env.example` باسم `.env` وحط المفتاح، وبعدين `npm start` وافتح http://localhost:3000
