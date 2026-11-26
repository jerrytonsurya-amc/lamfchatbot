# LAMF Bot — Project tracker

**Project:** Shriram Credit LAMF AI Assistant (Folio embed chatbot)  
**Repo:** `LAMF BOT`  
**Last updated:** 17-Nov-2026

Legend: **Done** = shipped in `main` (or stable in prod path) · **In progress** = built locally, not fully live/blocker · **Planned** = agreed direction, not complete

---

## Summary by area

| Area | Status | Notes |
|------|--------|--------|
| RAG / Gemini answers | Done | LAMF knowledge base, company guardrails, apply CTA |
| Embed widget (Folio) | Done + refresh | Phone OTP, chat UI, Apply → DigiLocker |
| ValueFirst SMS OTP | Done* | *Live SMS needs IP whitelist on ValueFirst |
| Digio DigiLocker PAN | Done | Sandbox; PAN saved to Firestore |
| MF Central CAS (new QR flow) | In progress | UAT creds in `.env`; response decrypt blocked on MF Central spec |
| Admin (`/admin`) | Done | Leads, chat threads, AI summary, PDF export |
| Hosting | Done | Vite + Express, Vercel serverless `/api/*`, embed script |

---

## Timeline (committed work — from git)

### Jul 2026 — Platform & first assistant

| Date | Work |
|------|------|
| **28-Jul-2026** | Split search indexes for faster Vercel loading; runtime diagnostics; document budget tuning |
| **29-Jul-2026** | Vercel deploy fixes (memory/Hobby limits); UI spacing tweaks |
| **30-Jul-2026** | CIFC-only research assistant; Chola-inspired UI refresh |

### Aug 2026 — Shriram LAMF + embed

| Date | Work |
|------|------|
| **14-Aug-2026** | Rebrand to **Shriram Credit LAMF AI Assistant** (Gemini, light theme) |
| **14-Aug-2026** | Embeddable website chat widget + live preview; Vercel Hobby serverless limits |
| **26-Aug-2026** | Chat answer quality improvements (tone/format from feedback) |

### Sep 2026 — Phone-gated widget & knowledge

| Date | Work |
|------|------|
| **15-Sep-2026** | Phone-gated embed widget; gold-themed UI; session-scoped storage; LAMF KB update |
| **15-Sep-2026** | Production RAG limits aligned with local for consistent answers |
| **29-Sep-2026** | Equity LTV **45%** in KB; chat input focus after send |
| **30-Sep-2026** | Product terms KB refresh; remove unprompted stocks disclaimer |
| **30-Sep-2026** | Password-protected **`/admin`** — user chats and lead scores |

### Oct 2026 — Product copy, admin, Folio, Firestore chat

| Date | Work |
|------|------|
| **05-Oct-2026** | NACH/bounce/eSign fees aligned with policy; apply link on loan intent |
| **08-Oct-2026** | Collateral Comfort in KB; remove internal “Risk Comfort” metrics |
| **08-Oct-2026** | Critical LTV wording (invocation language); LTV breach guidance cleanup |
| **08-Oct-2026** | Embed UI — Shriram branding, cleaner support header |
| **12-Oct-2026** | Admin: AI thread summaries, masked user labels, chat PDF export; Outlook-safe copy (no huge mailto body) |
| **13-Oct-2026** | Bot replies persisted to Firestore; thread `messages[]` model; sync fix for admin visibility |
| **15-Oct-2026** | **Folio** restyle; **OTP required** before opening verified chat |

### 05-Nov-2026 — Integrations (committed)

| Date | Work |
|------|------|
| **05-Nov-2026** | **ValueFirst** SMS OTP (send/verify APIs, `.env`, error message passthrough) |
| **05-Nov-2026** | **Digio** DigiLocker PAN (session/result APIs, popup flow, PAN to Firestore) |
| **05-Nov-2026** | Post-PAN redirect to MF Central (legacy URL); Apply modal and consent |
| **05-Nov-2026** | Test OTP `0000` + “press Continue again to skip” when SMS fails |
| **05-Nov-2026** | Git commit `4f31427` pushed to `main` |

---

## Recent work (this sprint — local / not all on `main`)

| Date | Work | Status |
|------|------|--------|
| **05-Nov-2026** | **UI redesign** — Inter typography, calmer Folio layout, phone/OTP/CAS screens, apply card, composer (no inner focus box) | Local changes |
| **05-Nov-2026** | **`CAS new flow.pdf`** reviewed — newCasRequest → MFC portal → QR → validateQRCode |
| **05–06-Nov-2026** | **MF Central CAS integration** — `server/mfcentral.js`, `/api/mfc/request` & `/api/mfc/validate`, QR upload in embed, launcher hosts for UAT/prod MFC | In progress |
| **06-Nov-2026** | **MFC UAT credentials** in `.env` (clientId `ranjani`, keys, JWK sign); OAuth token **works** | Done (config) |
| **06-Nov-2026** | **Blocker:** encrypted `response` from `newCasRequest` cannot be decrypted without MF Central encryption note / sample | Waiting on vendor |
| **12-Nov-2026** | Draft email to MF Central (Option A) — cipher, IV, signature, redirect key usage | Sent |
| **16-Nov-2026** | MF Central replied: AES/CBC/PKCS5Padding, IV = `globalaesvectors`, signature verified on encrypted response; recommends **OTP-based CAS flow** over QR | Done |
| **16-Nov-2026** | **Encryption fixed** — key = first 32 hex chars of SHA-256(`encryptDecryptKey`), IV `globalaesvectors`, AES-256-CBC. UAT `newCasRequest` and `casLamfRequest` (OTP flow) both accept our requests and return readable responses | Done — need UAT test PAN/mobile and post-OTP return details |
| **16-Nov-2026** | Found LAMF portal launch format (`lamf-sdk` `/api/auth/start?data=iv:cipher`, raw `redirectionEncryptionKey`) and return format (`?status=success&reqId=…`) | Done |
| **17-Nov-2026** | Switched Apply flow to MF Central **OTP (LAMF) flow**; removed QR upload. On return, popup shows passed / not completed; on pass, auto-redirect to `lamf.shriramcredit.in/user/dashboard` | Done (local) — holdings fetch still pending from MF Central |

---

## Feature checklist (what the bot does today)

| # | Capability | Date / milestone |
|---|------------|------------------|
| 1 | Answer LAMF questions from ingested docs (RAG + Gemini) | Aug–Sep 2026 |
| 2 | Out-of-scope guard + “Apply now” when user shows loan intent | Sep–Oct 2026 |
| 3 | Embeddable widget + `lamf-chatbot.js` host script | Aug 2026 |
| 4 | Mobile OTP gate (ValueFirst) + Firestore thread by phone | Oct–Nov 2026 |
| 5 | DigiLocker PAN for credit-limit step | 05-Nov-2026 |
| 6 | Store PAN verification metadata in Firestore (not Aadhaar) | 05-Nov-2026 |
| 7 | Admin dashboard: leads, full threads, summaries, PDF | Sep–Oct 2026 |
| 8 | MF Central CAS new flow (request → portal → QR upload) | Started Nov 2026 — pending decrypt |

---

## Integrations & environment

| Integration | Env / config | Status |
|-------------|--------------|--------|
| Firebase Firestore | `VITE_FIREBASE_*` | Done |
| Gemini | `GEMINI_*` | Done |
| ValueFirst OTP | `VF_*` | Done — **whitelist server IP** for real SMS |
| Digio DigiLocker | `DIGIO_*` | Done (sandbox) |
| MF Central CAS | `MFC_*`, JWK keys | Partial — **need encryption doc from MF Central** |
| Deploy secrets | Vercel env for `/api` | Required for production |

Reference: `.env.example` (placeholders; never commit `.env`).

---

## Open items / next steps

1. **MF Central** — Receive encryption specification or worked example; finish decrypt + end-to-end CAS test in UAT.
2. **MF Central** — Whitelist `MFC_RETURN_URL` (e.g. `http://localhost:5173/?mfc=return` and production URL).
3. **ValueFirst** — Whitelist deploy/server IP (**175.184.252.162** was identified earlier for dev).
4. **Git** — Commit pending Folio UI + MF Central CAS code when stable.
5. **Production** — Set all integration env vars on Vercel; smoke-test OTP, Digio, MFC on prod URLs.

---

## Key files (for handoff)

| Topic | Location |
|-------|----------|
| Embed UI | `src/components/embed/EmbedWidget.jsx`, `EmbedWidget.css` |
| OTP | `server/otp.js`, `server/valuefirst.js`, `api/otp/*` |
| Digio PAN | `server/digio.js`, `src/lib/digioPan.js`, `api/digio/*` |
| MF Central | `server/mfcentral.js`, `api/mfc/*` |
| Chat API | `server/gemini.js`, `api/chat.js` |
| Admin | `src/AdminApp.jsx`, `server/admin.js` |
| Host embed | `public/lamf-chatbot.js` |
| CAS flow reference | `CAS new flow.pdf` |

---

## How to update this tracker

After each merge or release:

1. Add a row under **Timeline** with date and one-line outcome.
2. Move items from **In progress** → **Done** in the summary table.
3. Refresh **Open items** and **Last updated** date.
