# Aira AI assistant: Shriram Credit LAMF Chatbot

**What it is:** A chat assistant for Shriram Credit's **Loan Against Mutual Funds (LAMF)**. It answers customer questions, verifies the customer, checks their PAN, and connects to MF Central for their mutual fund holdings before sending them to the Shriram Credit dashboard.

**Last updated:** 19-Nov-2026

Status key: **Working**, **Testing**, **Pending** (waiting on a third party)

---

## 1. The customer journey, start to end

```
Website → Chat icon → Mobile number → SMS OTP → Chat about LAMF
  → "Apply now" → Consent → PAN via DigiLocker → MF Central (OTP + select funds)
  → Back to chat: "Verification passed / not completed" → Go to dashboard
```

### Step 1: Opening the chat (Working)
- Shriram Credit's website adds one line of code (`lamf-chatbot.js`).
- A floating chat icon appears at the bottom-right of the page. Clicking it opens the **Aira** chat panel.
- The site can also open or close the chat itself (`window.LAMF_CHATBOT.open()` / `.close()`).

### Step 2: Mobile number (Working)
- The customer is asked for their **mutual fund linked mobile number** (+91).
- They must tick agreement to Shriram Credit's **T&C** and **Privacy Policy** before continuing.

### Step 3: SMS OTP verification (Working; live SMS pending IP whitelist)
- A one-time code is sent by SMS through **ValueFirst**.
- The customer enters the OTP to unlock the chat. A resend timer stops repeated requests.
- **Testing aids:** OTP `0000` works, and if SMS fails, pressing Continue again skips the OTP.
- The device remembers the verified number, so returning customers go straight to chat.

### Step 4: Chatting about LAMF (Working)
- The customer asks questions in plain language, for example "How much loan can I get?", "What is the interest rate?" or "How do I pledge my funds?".
- Answers come from Shriram Credit's **own LAMF documents** (FAQs, product terms, process notes) using Google Gemini AI. The bot does not make up policy.
- Covers eligibility, LTV (for example 45% on equity funds), fees and charges, the pledge process, withdrawals, repayment, and more.
- **Stays on topic:** off-topic or other-company questions get a polite "this assistant is only for LAMF" reply.
- Reliability features:
  - "Retry" if a reply fails
  - Offline and back-online notices
  - "New chat" to start fresh
  - A reminder never to share OTP, PIN, or password in chat

### Step 5: "Apply now" (Working)
- When the customer shows interest in a loan (eligibility, amount, how to apply), the bot shows **"Ready to check your credit limit? Apply now"**.

### Step 6: Consent and PAN verification via DigiLocker (Working; sandbox)
- A **"Check your credit limit"** popup explains three steps:
  1. Verify PAN with DigiLocker
  2. Fetch mutual fund holdings from MF Central
  3. See eligible limit and loan offers
- The customer ticks consent authorising Shriram Credit to verify PAN and fetch holdings.
- **DigiLocker (via Digio)** opens, and the customer logs in to confirm their PAN.
- The PAN is saved against the customer's record. **Aadhaar details are not stored.**

### Step 7: MF Central, fetching mutual fund holdings (Working in UAT)
- The bot creates a secure, encrypted request to **MF Central** using the verified PAN and mobile.
- If MF Central has no funds for that PAN and mobile, the customer sees the reason in the chat, for example "User has not invested in mutual funds".
- Otherwise the customer is taken to MF Central's own pages:
  1. **Secure Authentication:** enter the 6-digit OTP MF Central sends to their fund-registered mobile
  2. **Select funds:** a list of their fund houses with market values; they tick what to share and tap "Continue to Portfolio Import"
  3. **Fetching your portfolio:** a progress screen
  4. **Summary:** the number of fund houses, schemes, and folios fetched

### Step 8: Back to the chatbot, result popup (Working)
- MF Central sends the customer back to the chatbot with the outcome.
- **Passed:** "MF Central verification passed", with a **Go to dashboard** button.
- **Not completed:** shows MF Central's reason, with **Try again** and (testing only) **Continue to dashboard**.
- The outcome (`completed` / `failed`) is saved on the customer's record.

### Step 9: Shriram Credit dashboard (Pending)
- The customer goes to `https://lamf.shriramcredit.in/user/dashboard`.
- **Pending:** passing the customer's details and holdings to the dashboard. This needs Shriram Credit's dashboard APIs, and the holdings fetch from MF Central.

---

## 2. What is saved for each customer

Stored in **Firebase Firestore**, one record per mobile number.

| Data | When |
|------|------|
| Mobile number (OTP-verified) | Step 3 |
| Full chat history (customer and bot messages) | Step 4 onwards |
| Apply consent | Step 6 |
| PAN and DigiLocker request ID | Step 6 |
| MF Central request IDs (`reqId`, `clientRefNo`) and status | Steps 7 and 8 |
| Mutual fund holdings summary | **Pending** (once MF Central provides the data) |

Not stored: Aadhaar details, OTPs, passwords.

---

## 3. Admin dashboard for the Shriram team (Working)

URL: `<chatbot-site>/admin`, password protected.

- **All customer chats** in one list, with full conversations.
- **Lead score (0–100)** with a **Hot / Warm / Cold** label, based on what the customer asked:
  - wants to apply
  - mentioned an amount
  - asked about eligibility, interest and charges, documents and process, their own funds, or repayment
  - "not interested" lowers the score
- **AI summary** of any conversation in one click.
- **Download PDF** of a conversation.
- Masked customer labels for privacy.

---

## 4. Integrations

| Service | Purpose | Status |
|---------|---------|--------|
| Google Gemini | Answers LAMF questions from Shriram's documents; admin summaries | Working |
| ValueFirst | SMS OTP for the mobile number | Working; **server IP needs whitelisting** for live SMS |
| Digio / DigiLocker | PAN verification | Working (sandbox) |
| MF Central | Investor OTP, fund selection, holdings | Working in UAT; holdings data **pending** |
| Firebase Firestore | Customer records and chat history | Working |
| Vercel | Hosting the chatbot and its APIs | Working |

---

## 5. Security and privacy

- Chat is unlocked only after mobile OTP verification.
- Requests to MF Central are encrypted (AES-256) and digitally signed (RSA). Their responses are verified and decrypted on the server.
- Secret keys stay on the server and are never sent to the browser.
- Aadhaar data from DigiLocker is not stored.
- The admin area is password protected.
- Customers are reminded not to share OTP, PIN, or password in chat.

---

## 6. Pending before launch

1. **MF Central:** API or callback to receive the selected holdings after the customer finishes.
2. **MF Central:** show "Shriram Credit" instead of the UAT placeholder "BCD Bank" on their OTP page.
3. **MF Central:** whitelist the chatbot's return URL (`<chatbot-site>/embed`), and provide production credentials.
4. **Shriram Credit:** dashboard APIs to pass customer details and holdings to `/user/dashboard`.
5. **ValueFirst:** whitelist the production server IP for live SMS.
6. **Digio:** switch from sandbox to production.
7. **Turn off testing shortcuts:** OTP `0000`, the skip-OTP option, and "Continue to dashboard" without MF Central.
