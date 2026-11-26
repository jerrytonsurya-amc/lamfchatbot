# Product requirements: Aira

**Product:** Aira AI assistant, for Shriram Credit Loan Against Mutual Funds  
**Document status:** Approved for build  
**Version:** 1.0  
**Date:** 28 July 2026  
**Audience:** Product, content, engineering, and the Shriram Credit LAMF team

This document defines what Aira must do before any of it is built. It is the agreement for the first release.

---

## 1. Problem

Customers looking at a Loan Against Mutual Funds have the same questions again and again: eligibility, how much they can borrow, interest, fees, pledge, repayment, and how to start. Those answers live in program documents, FAQs, and calling scripts. They are hard to find on a website, and a call-centre script is not available at the moment someone is reading a page.

Shriram Credit already has an online application at [lamf.shriramcredit.in](https://lamf.shriramcredit.in/). That site should remain the place where a customer verifies identity, connects mutual funds, and completes the loan. A chat on every Shriram web page should answer the questions and then send an interested customer there. The chat must not become a second application.

## 2. Goal

Ship an embeddable assistant that:

1. Answers only Shriram Credit LAMF questions, from approved material.
2. Knows which visitor is which, using a verified Indian mobile number.
3. Offers **Apply now** when the person is actually exploring a loan, and opens the official LAMF site.
4. Gives the Shriram team a private view of those conversations, scored as leads.

## 3. Who it is for

| Person | What they need |
|---|---|
| Prospective borrower | A short, trustworthy answer, then a clear way to apply |
| Existing site visitor | The assistant on the page they are already on, without a new app to install |
| Shriram LAMF team | Every chat, a sense of who is serious, and a way to read or export a thread |

## 4. What this release includes

- A floating chat on any website that pastes one snippet.
- A named assistant, **Aira AI assistant**, for Shriram Credit Loan Against Mutual Funds.
- Mobile number, agreement to terms, and a one-time SMS code before the conversation opens.
- Answers grounded in the approved LAMF knowledge (program document, customer FAQs, and calling knowledge).
- A refusal when the question is not about this product.
- An **Apply now** action that leaves the chat and opens `https://lamf.shriramcredit.in/`.
- A password-protected admin view of chats, lead scores, a written summary, and a PDF of a thread.

## 5. What this release does not include

- Completing KYC, PAN, or DigiLocker inside the chat.
- Fetching mutual fund holdings or talking to MF Central from the chat.
- Showing a credit limit, sanction, or agreement inside the chat.
- Taking OTPs, PINs, passwords, or card details as part of the loan.
- Answering about other companies, equity shares as collateral, or topics outside LAMF.
- A customer login on the chatbot itself. The official site owns the application account.

If a customer asks how to proceed, Aira explains the idea and points them to the official site. It does not pretend to have checked their funds.

## 6. Customer journey

1. The visitor sees an **Aira** button at the bottom-right of the page and opens the panel.
2. Aira asks for the mobile number linked to them, with country code +91, and requires agreement to Shriram Credit’s terms and privacy policy.
3. Aira sends a one-time code by SMS. The visitor enters it. The chat then opens. The same browser may remember that the number was verified, so a later visit can go straight to the chat.
4. The visitor asks about the loan. Aira answers in plain language from the approved material.
5. When the question shows real interest in borrowing (eligibility, amount, how to apply, and similar), Aira shows **Apply now**.
6. **Apply now** opens `https://lamf.shriramcredit.in/` in the page the visitor is actually on, including when the chat itself is inside a frame.
7. The visitor can start a **New chat**, which forgets the number on that browser and returns to the mobile step. Closing the panel only hides it.

## 7. Requirements

### 7.1 Embedding

1. A site adds Aira by placing a small script before `</body>`. The script is hosted with Aira, not copied into each site.
2. The default control is a floating button. The host page may also open, close, or toggle the panel from its own script.
3. The conversation itself loads from Aira’s `/embed` address so the host page does not have to ship the chat UI.
4. The panel must be usable on a phone and on a desktop browser.
5. Aira may redirect the top window only to `https://lamf.shriramcredit.in/`. No other site may be opened by that redirect.

### 7.2 Identity

1. The chat stays locked until the mobile number is a valid 10-digit Indian number and the visitor has accepted the terms and privacy policy.
2. The one-time code is sent by SMS through the approved SMS provider. The visitor can ask for another code after a short wait.
3. A wrong code is rejected with a clear message. The code is never stored in the chat transcript.
4. Aira must not ask the visitor to paste an OTP, PIN, password, or CVV into the chat. If they offer one, Aira refuses and tells them to enter codes only on official Shriram Credit pages.

### 7.3 Answers

1. Every product answer must come from the approved LAMF knowledge. Aira must not invent rates, fees, eligibility, or process steps.
2. Answers should be short, in the voice of a Shriram Credit assistant, and may use simple formatting and the official apply link when the visitor is asking how to start.
3. Questions that are not about Shriram Credit LAMF receive a single, polite boundary: this assistant covers LAMF only.
4. Loan against shares or individual stocks is out of product. Aira states that the loan is against eligible mutual fund units only.
5. If an answer fails to generate, the visitor can retry that question. If the browser is offline, Aira says so and sends the waiting question when the connection returns.
6. The visitor can type the next question as soon as the previous reply is done. The input is not decorated with a standing security slogan.

### 7.4 Apply

1. **Apply now** appears only after an assistant reply, and only when the visitor’s last question shows interest in a LAMF loan. Greetings and unrelated chat do not show it.
2. Pressing **Apply now** opens `https://lamf.shriramcredit.in/` immediately. There is no extra form, consent popup, or verification step in Aira.
3. Aira may record that this verified number chose to apply, so the team can see intent. It does not collect PAN or portfolio data.

### 7.5 What must be true in the knowledge

Customer-facing answers must follow the approved program document. For this release, that includes at least:

- Interest **starts from 9.75% per annum**. The rate shown to a customer depends on sanctioned limit, credit score, and whether the funds are equity or debt. Aira does not quote an upper cap. Once sanctioned, the rate stays fixed for the tenure. Interest is charged on the amount withdrawn.
- **Pre-closure charges are nil.** Part-payment charges are nil. Early closure does not add a fee.
- Processing fee, AMC and renewal, lien removal, and withdrawal rules are stated exactly as in the program document, not paraphrased into new numbers.
- Eligible and ineligible funds stay as written in the program document.
- Equity mutual fund LTV and debt mutual fund LTV stay as written in the program document.
- The loan is offered on the tenure and repayment shape described in the program document (including the balloon structure, where interest is paid through the tenure and principal at the end).

A later change to the program document is a content change, not a new product. Aira’s answers must be updated to match before that change is told to customers.

### 7.6 Admin

1. `/admin` is not linked from the public chat. It asks for a password before any lead is shown.
2. The team sees one thread per verified mobile number, with the full exchange.
3. Each thread has a lead score from 0 to 100 and a label: **Hot** (70 and above), **Warm** (40–69), or **Cold** (below 40). The score rises when the visitor asks to apply, names an amount, or asks about eligibility, pricing, process, their own funds, or repayment. A clear “not interested” lowers it.
4. The team can generate a short written summary of one thread and download that thread as a PDF.
5. Customer phone numbers shown in the list should not be the only way to recognise a row; the screen must stay usable without broadcasting full numbers in every label.

### 7.7 Records

For each verified number, Aira keeps:

- the number
- the conversation
- that the visitor accepted the terms before chatting
- that they pressed **Apply now**, when they do

Aira does not keep OTPs, passwords, Aadhaar, PAN, or fund holdings.

## 8. Experience principles

- Aira should look like a Shriram assistant: calm, compact, and specific. It should not look like a generic chat gadget.
- The name on the header is **Aira**, with the line “AI assistant”.
- One task at a time. The panel either asks for the number, asks for the code, or shows the conversation.
- Apply is a handoff, not a second journey. The official site does the rest.

## 9. Security and privacy

- The chat API and the SMS provider credentials stay on Aira’s server.
- The admin password is a server setting, not something shipped to the browser in source.
- Terms and privacy links go to the published Shriram Credit pages.
- Host pages cannot make the embed script send visitors anywhere except the official LAMF site.

## 10. Success

The first release is successful when:

- A marketer can paste the snippet on a page and see Aira without an Aira developer on that site.
- A visitor with a real handset can pass the SMS check and get an answer that matches the program document.
- Asking “what is the interest rate?” produces “starting from 9.75% per annum” and does not invent a maximum.
- Asking to share an OTP is refused.
- **Apply now** lands on `https://lamf.shriramcredit.in/`.
- The LAMF team can open admin, tell a hot lead from a cold one, and export a conversation.

## 11. Open points, not blockers for the writing of this PRD

These can be decided while building. They do not change the journey above.

- Whether the apply link should add a source marker so the LAMF site can see that the visitor came from Aira.
- How long a browser should remember a verified number.
- The exact SMS sender name and template, once the SMS provider account is ready.
- Whether a future release should pass the verified mobile number into the LAMF site. This release does not.

## 12. Acceptance for the first release

| # | Check |
|---|---|
| 1 | Snippet on a blank page shows the Aira button and opens the panel |
| 2 | Chat does not open without terms acceptance and a valid mobile number |
| 3 | A correct SMS code opens the chat; a wrong code does not |
| 4 | An LAMF question is answered from the knowledge, not from a general guess |
| 5 | A non-LAMF question is declined |
| 6 | Interest and pre-closure answers match section 7.5 |
| 7 | **Apply now** opens only the official LAMF home page |
| 8 | Admin rejects a wrong password and lists threads with Hot, Warm, and Cold |
| 9 | Summary and PDF work for one thread |
| 10 | Nothing in the chat collects PAN, Aadhaar, or an OTP for the loan |
