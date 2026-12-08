# Aira chatbot — consent, OTP, and handoff to lamf.shriramcredit.in

**For:** Quicklend, Shriram Credit website onboarding  
**From:** Aira chatbot (https://lamfchatbot.vercel.app)  
**Date:** 7 December 2026  
**Status:** This describes what is live today. Single sign-on is not built yet.

The aim is to let a customer who has already verified their mobile number in Aira skip the OTP step on https://lamf.shriramcredit.in/. Today the website cannot do that safely, because Aira does not pass a proof of verification.

---

## 1. JavaScript the website already uses

There is one embed file. It is not a consent-management SDK and it has no stages for the website to hook into.

Paste before `</body>` on a page that should show the chatbot:

```html
<script>
  window.LAMF_CHATBOT_CONFIG = {
    baseUrl: 'https://lamfchatbot.vercel.app'
  };
</script>
<script src="https://lamfchatbot.vercel.app/lamf-chatbot.js" defer></script>
```

The script file is `public/lamf-chatbot.js`. It only does three things:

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

These stages are inside the chat panel. They are not exposed as JavaScript callbacks.

| Stage | What the customer does | What is stored |
|---|---|---|
| 1. Open | Aira says “Hi, I am Aira. Do you need any help?” | Nothing |
| 2. First message | Customer types a question | The question is held in the chat until OTP succeeds |
| 3. Consent and mobile | Customer ticks consent and enters a 10-digit Indian mobile number. The tick is required before an SMS is sent. | Consent text below. Mobile is not trusted until OTP succeeds. |
| 4. OTP | Customer enters the 4-digit SMS code. Code expires in 5 minutes. Resend waits 30 seconds. | After a correct code, this browser stores the mobile number and a flag that OTP succeeded. |
| 5. Chat | Aira answers the question from stage 2. | Chat is saved against that mobile number. |
| 6. Apply now | Customer is sent to the LAMF site. | Same consent record is written again. No login token is created. |

Consent text, shown next to the checkbox at stage 3:

> By proceeding, I agree to T&C and Privacy Policy of Shriram Credit

Links:

- Terms: https://www.shriramcredit.in/terms-and-conditions
- Privacy: https://www.shriramcredit.in/privacy-policy

SMS is sent by ValueFirst from the chatbot server. The website never sees the code.

---

## 3. What Apply now sends today

```
https://lamf.shriramcredit.in/?utm_source=aira&utm_medium=chatbot&utm_campaign=aira
```

That is the full handoff. The query string has the campaign name only. It does not include:

- the mobile number
- a statement that OTP succeeded
- the consent timestamp
- a signed token

The website therefore has no way to know that this visitor already passed OTP. Skipping OTP based on the UTM parameters alone would let anyone skip it by typing the URL.

---

## 4. Why the website cannot read the chatbot session

After OTP, Aira stores two values in the browser on `lamfchatbot.vercel.app`:

| Key | Value |
|---|---|
| `lamf_user_phone` | 10-digit mobile number |
| `lamf_phone_otp_verified` | `1` |

`lamf.shriramcredit.in` cannot read those values. They belong to a different site. They are also not proof: anyone can set them in their own browser. They must not be used to skip OTP on the website.

Consent is also saved in the chatbot database (Firebase), on a record keyed by mobile number: `consentAccepted`, `consentText`, `consentAt`, `mfLinkedMobile`. That database is not shared with the website.

---

## 5. What we need from Quicklend to skip website OTP

Aira can add a short-lived signed session at the moment the customer clicks **Apply now**. The website must check that signature on its own server before it skips OTP. The browser must not be trusted to say “already verified”.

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
| `consentText` | The sentence in section 2 |
| `consentAt` | Time the customer ticked consent |
| `issuedAt` | Time the token was created |
| `expiresAt` | Short life, for example 10 minutes |
| `source` | `aira` |

The token should be signed with a secret known only to the chatbot server and the website server. The website rejects a token that is expired, altered, or reused.

If that check passes, the website can prefill the mobile number and skip its own OTP. If the check fails, the website runs OTP as it does today.

This token does not exist yet. Building it is a small change on the chatbot side once Quicklend confirms:

1. The query parameter name (`session` or another name).
2. The signing method they can verify (for example HMAC-SHA256).
3. How long the token may live.
4. Whether a token may be used once only.
5. Which onboarding step is skipped, and which consent the website still shows itself.

---

## 6. Walkthrough

We can schedule the Quicklend walkthrough on this note. There is no separate consent-management JavaScript file to send beyond `lamf-chatbot.js`, described above.

Please treat section 5 as the proposal for UAT and production, not as a feature that is already live.
