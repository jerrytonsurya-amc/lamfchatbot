# Aira chatbot — consent, OTP, and handoff to lamf.shriramcredit.in

**For:** Quicklend, Shriram Credit website onboarding  
**From:** Aira chatbot (https://lamfchatbot.vercel.app)  
**Date:** 8 December 2026  
**Status:** Consent One is live in the chatbot. Single sign-on to the website is not built yet.

A customer who already verified their mobile number in Aira still cannot skip OTP on https://lamf.shriramcredit.in/. Apply now does not pass a proof of that verification.

---

## 1. JavaScript the website already uses

Paste this before `</body>` on a page that should show the chatbot:

```html
<script>
  window.LAMF_CHATBOT_CONFIG = {
    baseUrl: 'https://lamfchatbot.vercel.app'
  };
</script>
<script src="https://lamfchatbot.vercel.app/lamf-chatbot.js" defer></script>
```

`public/lamf-chatbot.js` does three things:

1. Draws the **Ask Aira** button.
2. Opens the chat in a frame at `https://lamfchatbot.vercel.app/embed`.
3. If that frame asks the parent page to go to `https://lamf.shriramcredit.in/`, the parent page follows that address, including any query string.

Optional controls on the host page:

```javascript
window.LAMF_CHATBOT.open();
window.LAMF_CHATBOT.close();
window.LAMF_CHATBOT.toggle();
```

There is no consent event, no login event, and no session object on `window`.

---

## 2. Stages inside the chatbot

These stages are inside the chat panel. They are not JavaScript callbacks for the website.

| Stage | What the customer does | What is stored |
|---|---|---|
| 1. Open | Aira says “Hi, I am Aira. Do you need any help?” | Nothing |
| 2. First message | Customer types a question | The question is held until OTP succeeds |
| 3. Mobile number | Aira asks for the number. Only the number field is shown. The customer types 10 digits and presses enter. | The number is shown in the chat. It is not trusted yet. |
| 4. Terms | The line “I agree to the terms and conditions” and the tick appear. Ticking opens the Consent One notice for **C000125**. The customer must accept it. Closing the notice leaves the box unticked. | Consent One records the acceptance against that mobile number. |
| 5. OTP | Aira sends a 4-digit SMS code. It expires in 5 minutes. Resend waits 30 seconds. | After a correct code, this browser stores the mobile number and a flag that OTP succeeded. The Consent One receipt id is saved on the chat record. |
| 6. Chat | Aira answers the question from stage 2. | Chat is saved against that mobile number. |
| 7. Apply now | Customer is sent to the LAMF site. | No login token is created. |

The terms notice is not a link to shriramcredit.in. It is the published Consent One notice **C000125** (Loan Against Mutual Funds, version 1.0).

SMS is sent by ValueFirst from the chatbot server. The website never sees the code.

---

## 3. How consent is sent

The visitor’s browser only talks to `https://lamfchatbot.vercel.app`. The chatbot server talks to Consent One.

| Browser calls | Chatbot server then calls Consent One |
|---|---|
| `GET /api/consent/sdk` | `GET /sdk/consent-one.js` |
| `GET /api/consent/proxy/v1/catalog/C000125` | `GET /v1/catalog/C000125` |
| `GET /api/consent/token?mobile=…&otp_ref=…` | `POST /v1/customer-sessions` with the server-only app key |
| `POST /api/consent/proxy/v1/consents` | `POST /v1/consents` |

The customer token lasts about 15 minutes. The app key never goes to the browser. The page receives only the token.

On success, Consent One returns a receipt. After OTP, Aira stores `consentAccepted`, `consentText` (“I agree to the terms and conditions”), `consentId` (`C000125`), and `consentReferenceId` on the chat record in Firebase. That database is not shared with the website.

---

## 4. What Apply now sends today

```
https://lamf.shriramcredit.in/?utm_source=aira&utm_medium=chatbot&utm_campaign=aira
```

That is the full handoff. The query string names the chatbot only. It does not include:

- the mobile number
- a statement that OTP succeeded
- the Consent One receipt id
- a signed token

The website cannot tell that this visitor already passed OTP. Skipping OTP from the UTM parameters alone would let anyone skip it by typing the URL.

---

## 5. Why the website cannot read the chatbot session

After OTP, Aira stores two values in the browser on `lamfchatbot.vercel.app`:

| Key | Value |
|---|---|
| `lamf_user_phone` | 10-digit mobile number |
| `lamf_phone_otp_verified` | `1` |

`lamf.shriramcredit.in` cannot read those values. They belong to a different site. Anyone can set them in their own browser. They must not be used to skip OTP on the website.

---

## 6. What we need from Quicklend to skip website OTP

Aira can add a short-lived signed session when the customer clicks **Apply now**. The website must check that signature on its own server before it skips OTP.

Suggested redirect, once both sides agree the format:

```
https://lamf.shriramcredit.in/?utm_source=aira&utm_medium=chatbot&utm_campaign=aira&session=<signed-token>
```

Suggested contents of the token, set by the chatbot server:

| Field | Meaning |
|---|---|
| `mobile` | 10-digit number that passed OTP |
| `otpVerified` | `true` |
| `consentAccepted` | `true` |
| `consentId` | `C000125` |
| `consentReferenceId` | Receipt id returned by Consent One |
| `issuedAt` | Time the token was created |
| `expiresAt` | Short life, for example 10 minutes |
| `source` | `aira` |

The token should be signed with a secret known only to the chatbot server and the website server. The website rejects a token that is expired, altered, or reused.

If that check passes, the website can prefill the mobile number and skip its own OTP. If the check fails, the website runs OTP as it does today.

This token does not exist yet. Building it needs Quicklend to confirm:

1. The query parameter name (`session` or another name).
2. The signing method they can verify (for example HMAC-SHA256).
3. How long the token may live.
4. Whether a token may be used once only.
5. Which onboarding step is skipped, and whether the website still shows its own consent.

---

## 7. Walkthrough

Consent inside Aira is the flow in sections 2 and 3. The embed script in section 1 does not carry consent or a session.

Section 6 is the proposal for skipping OTP on the website in UAT and production. It is not live.
