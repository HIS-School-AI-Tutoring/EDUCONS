# EduCons · Your Private English Tutor

A talking private English tutor website. The avatar answers in text and voice at the same time, corrects your mistakes (grammar, vocabulary, spelling and pronunciation), builds your speaking fluency and conversation, and teaches from your own PDF, Word, PowerPoint and text files. It runs on Google's free Gemini API. With billing on the key, it can also use Google Search for news (`WEB_SEARCH=on`).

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
| `GEMINI_FALLBACK_MODEL` | No | Models tried in order when the main one has no free quota left. Default `gemini-3.5-flash-lite,gemini-3.1-flash-lite`, or `none` |
| `GEMINI_THINKING_LEVEL` | No | How much the model thinks before answering. Default `low` (quick replies); `medium`, `high` or `none` |
| `WEB_SEARCH` | No | `on` lets the tutor use Google Search for news. Google Search is not in Gemini's free tier, so it needs billing on the key. Default off |
| `RATE_LIMIT_PER_10_MIN` | No | Messages per person per 10 minutes. Default 40 |
| `PRIVACY_NOTICE` | No | `off` hides the note that Google's free tier may use messages |


## The 3D tutor

The tutor is a realistic 3D head drawn in the browser with three.js and the TalkingHead library (both MIT licensed, in `public/lib/`). Its lips, teeth, tongue and jaw follow every word the voice says, it blinks, keeps eye contact, moves its head while speaking, and shows expressions (smiling, thinking, surprised) from each reply. If a device can't draw 3D, the photo tutor is shown instead; learners can also pick it in Settings → Tutor's look.

- The model is `public/assets/tutor.glb` (about 11 MB, downloaded once, then cached).
- The included model is TalkingHead's Avatar SDK sample. Its license isn't stated, so use it for testing and replace it before public use.
- To use your own avatar: make one at Avaturn (Type 2 avatars work with TalkingHead; free for non-commercial use, and commercial use must be reported to Avaturn), download the .glb, save it as `public/assets/tutor.glb`, and adjust `MODEL` in `public/avatar3d.js` (`body: 'F'` for a woman; remove `retarget` if the head sits wrong).

## Notes

- Voice notes: the browser records the learner, turns the recording into a small WAV file and sends it with the message, so the tutor hears the pronunciation. Up to 75 seconds per message. If a browser can't record, the microphone types what the learner says instead (best in Chrome or Edge).
- The tutor's voice is the browser's own voice. Microsoft Edge and Chrome have the most natural English voices; pick one in Settings.
- Study materials are read inside the browser and kept in that browser only. Scanned PDFs are read page by page with Gemini (first 40 pages).
- On Google's free tier, Google may use messages to improve its products. For private data, turn on billing for the key in Google AI Studio.

---

# EduCons بالعربي

موقع مدرس English خاص بأفاتار بيتكلم. بيرد بالكتابة والصوت مع بعض، ويصحح أخطاءك في الجرامر والكلمات والإملاء والنطق، ويدربك على الطلاقة والمحادثة، ويشرحلك من ملفاتك PDF و Word و PowerPoint و Text. شغال على Gemini المجاني من جوجل، ولو فعّلت الدفع على المفتاح يقدر يدور في جوجل على الأخبار (WEB_SEARCH=on).

## الرفع على GitHub و Vercel

1. خد مفتاح مجاني من https://aistudio.google.com/apikey
2. ارفع كل الملفات اللي جوه الفولدر ده على GitHub (الملفات نفسها مش الفولدر اللي حواليها). مترفعش ملف `.env` أبداً.
3. في Vercel اعمل Import للمستودع، واختار Framework Preset: **Other**، وسيب إعدادات الـ Build فاضية.
4. في **Settings → Environment Variables** ضيف `GEMINI_API_KEY` وحط المفتاح.
5. اعمل Deploy، ولو غيرت أي متغير اعمل Redeploy.

## التشغيل على جهازك

انسخ `.env.example` باسم `.env` وحط المفتاح، وبعدين `npm start` وافتح http://localhost:3000
