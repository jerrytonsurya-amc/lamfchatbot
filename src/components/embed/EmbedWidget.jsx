import { useState, useRef, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { reportMfResult, requestMfCas, requestPhoneOtp, sendEmbedChatMessage, verifyPhoneOtp } from '../../lib/embedApi';
import {
  subscribeToPhoneChat,
  addPhoneMessage,
  recordApplyConsent,
  recordPanForCreditLimit,
  isFirebaseConfigured,
} from '../../lib/firebase.js';
import { loadPhoneMessages, savePhoneMessages } from '../../lib/phoneChatStorage.js';
import {
  getVerifiedPhone,
  setStoredPhone,
  clearStoredPhone,
  markPhoneOtpVerified,
  isValidIndianPhone,
  normalizePhone,
  formatPhoneDisplay,
} from '../../lib/phoneSession.js';
import { loadDigioClient, verifyPanWithDigio } from '../../lib/digioPan.js';
import { detectOutOfScopeQuestion, getOutOfScopeMessage, shouldOfferLamfApply, stripApplyInvitation } from '../../../shared/companyGuard.js';
import { normalizeMessageRole } from '../../../shared/messageRole.js';
import './EmbedWidget.css';

const TEST_OTP = '0000';
const TERMS_URL = 'https://www.shriramcredit.in/terms-and-conditions';
const PRIVACY_URL = 'https://www.shriramcredit.in/privacy-policy';
const MFC_TICKET_KEY = 'mfcCasTicket';
const DASHBOARD_URL = 'https://lamf.shriramcredit.in/user/dashboard';
// Testing only: lets users reach the dashboard when MF Central fails. Set to false before launch.
const ALLOW_DASHBOARD_WITHOUT_MFC = true;

function isMfCentralLink(url) {
  try {
    const next = new URL(url);
    return next.protocol === 'https:'
      && (next.hostname === 'mfcentral.com' || next.hostname.endsWith('.mfcentral.com'));
  } catch {
    return false;
  }
}

function readMfcTicket() {
  try {
    const raw = sessionStorage.getItem(MFC_TICKET_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return typeof parsed?.ticket === 'string' ? parsed.ticket : '';
  } catch {
    return '';
  }
}

/** MF Central sends the investor back with ?status=success|error&reqId=…[&message=…]. */
function readMfcReturn() {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const status = params.get('status');
  if (status !== 'success' && status !== 'error') return null;
  return {
    status,
    reqId: params.get('reqId') || '',
    message: (params.get('message') || '').slice(0, 200),
  };
}

function goToPage(href) {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'lamf-chatbot-redirect', url: href }, '*');
    }
  } catch {
    /* parent may be cross-origin */
  }
  try {
    if (window.top && window.top !== window) {
      window.top.location.assign(href);
      return;
    }
  } catch {
    /* top window may be cross-origin */
  }
  window.location.assign(href);
}

function redirectToMfCentral(url) {
  if (!isMfCentralLink(url)) {
    throw new Error('MF Central returned an unexpected link.');
  }
  goToPage(new URL(url).href);
}

const markdownComponents = {
  a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
};

function FolioFace() {
  return (
    <span className="folio-face" aria-hidden="true">
      <span className="folio-eye" />
      <span className="folio-eye" />
    </span>
  );
}

function AssistantCopy({ content }) {
  return (
    <div className="embed-assistant">
      <div className="embed-assistant-copy">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
          {content}
        </ReactMarkdown>
      </div>
    </div>
  );
}

function EmbedBubble({ role, content, isLoading }) {
  const isUser = role === 'user';

  return (
    <div className={`embed-bubble ${role}`}>
      {!isUser && <FolioFace />}
      <div className="embed-bubble-body">
        {isLoading ? (
          <div className="embed-typing">
            <span />
            <span />
            <span />
          </div>
        ) : isUser ? (
          <p>{content}</p>
        ) : (
          <AssistantCopy content={content} />
        )}
      </div>
    </div>
  );
}

function FailedReply({ onRetry }) {
  return (
    <div className="embed-fail">
      <FolioFace />
      <div className="embed-fail-card">
        <p>Sorry, that reply did not come through.</p>
        <button type="button" className="embed-text-link" onClick={onRetry}>
          Try Again
        </button>
      </div>
    </div>
  );
}

/** Skip a local copy when the saved chat already ends with this reply. */
function appendIfNew(prev, message) {
  const last = prev[prev.length - 1];
  if (last && last.role === message.role && last.content === message.content) return prev;
  return [...prev, message];
}

function latestUserQuestion(messages) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') return messages[i].content || '';
  }
  return '';
}

function CreditLimitPopup({ phone, onClose, onSubmit, saving, error }) {
  const [authorized, setAuthorized] = useState(false);
  const [environment, setEnvironment] = useState('');
  const [sdkReady, setSdkReady] = useState(false);
  const [opening, setOpening] = useState(false);
  const [localError, setLocalError] = useState('');
  const startingRef = useRef(false);
  const busy = saving || opening;
  const ready = authorized && sdkReady && !busy;

  useEffect(() => {
    let cancelled = false;
    loadDigioClient()
      .then((config) => {
        if (cancelled) return;
        setEnvironment(config.environment || 'sandbox');
        setSdkReady(true);
      })
      .catch((err) => {
        if (!cancelled) setLocalError(err.message || 'Could not load DigiLocker.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const startVerification = (e) => {
    e.preventDefault();
    if (!ready || startingRef.current) return;
    startingRef.current = true;
    setLocalError('');
    setOpening(true);
    verifyPanWithDigio(phone, environment)
      .then((result) => onSubmit(result.pan, { requestId: result.requestId }))
      .catch((err) => setLocalError(err.message || 'Could not verify PAN.'))
      .finally(() => {
        startingRef.current = false;
        setOpening(false);
      });
  };

  const shownError = localError || error;

  return (
    <div className="embed-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="embed-modal"
        role="dialog"
        aria-labelledby="credit-limit-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="embed-modal-close" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
        <h2 id="credit-limit-title">Check your credit limit</h2>
        <ol className="embed-steps">
          <li>Verify your PAN with DigiLocker</li>
          <li>Fetch your mutual fund holdings from MF Central</li>
          <li>See your eligible limit and loan offers</li>
        </ol>
        <form onSubmit={startVerification}>
          <label className="embed-pan-consent">
            <input
              type="checkbox"
              checked={authorized}
              onChange={(e) => {
                setAuthorized(e.target.checked);
                if (localError) setLocalError('');
              }}
            />
            <span>
              I authorize Shriram Credit to verify my PAN through DigiLocker and to fetch my mutual fund portfolio
              holdings from MF Central to assess my eligibility and credit limit for a Loan Against Mutual Funds.
            </span>
          </label>
          {shownError && <p className="embed-welcome-error">{shownError}</p>}
          <button type="submit" className="embed-credit-btn" disabled={!ready}>
            {opening ? 'Opening DigiLocker…' : saving ? 'Opening MF Central…' : sdkReady ? 'Verify PAN' : 'Loading DigiLocker…'}
          </button>
          {ALLOW_DASHBOARD_WITHOUT_MFC && error && !busy && (
            <button type="button" className="embed-credit-btn embed-credit-btn--ghost" onClick={() => goToPage(DASHBOARD_URL)}>
              Continue to dashboard
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

function MfcResultPopup({ result, onRetry, onClose }) {
  const passed = result.passed;

  return (
    <div className="embed-modal-backdrop" role="presentation">
      <div className="embed-modal embed-mfc-result" role="alertdialog" aria-labelledby="mfc-result-title">
        {!passed && (
          <button type="button" className="embed-modal-close" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        )}
        <div className={`embed-mfc-badge ${passed ? 'is-passed' : 'is-failed'}`} aria-hidden="true">
          {passed ? (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path d="M7 7l10 10M17 7L7 17" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          )}
        </div>
        <h2 id="mfc-result-title">
          {passed ? 'MF Central verification passed' : 'MF Central verification not completed'}
        </h2>
        <p>
          {passed
            ? 'Your mutual fund details were shared successfully.'
            : result.message || 'MF Central could not complete the verification. You can try again.'}
        </p>
        {passed ? (
          <button type="button" className="embed-credit-btn" onClick={() => goToPage(DASHBOARD_URL)}>
            Go to dashboard
          </button>
        ) : (
          <>
            <button type="button" className="embed-credit-btn" onClick={onRetry}>
              Try again
            </button>
            {ALLOW_DASHBOARD_WITHOUT_MFC && (
              <button type="button" className="embed-credit-btn embed-credit-btn--ghost" onClick={() => goToPage(DASHBOARD_URL)}>
                Continue to dashboard
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function WidgetHeader({ onClose, onNewChat, showNewChat }) {
  return (
    <header className="embed-widget-header">
      <div className="embed-header-brand">
        <FolioFace />
        <div className="embed-header-copy">
          <h1>Folio</h1>
          <p>Shriram Credit loan assistant</p>
        </div>
      </div>
      <div className="embed-header-actions">
        {showNewChat && (
          <button type="button" className="embed-new-chat" onClick={onNewChat}>
            New chat
          </button>
        )}
        <button type="button" className="embed-widget-close" onClick={onClose} aria-label="Close chat">
          <CloseIcon />
        </button>
      </div>
    </header>
  );
}

export default function EmbedWidget({ onClose, standalone = false }) {
  const [phase, setPhase] = useState(() => (getVerifiedPhone() ? 'chat' : 'welcome'));
  const [phone, setPhone] = useState(() => getVerifiedPhone());
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [pendingPhone, setPendingPhone] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpChallenge, setOtpChallenge] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [resendWait, setResendWait] = useState(0);
  const [skipOtpReady, setSkipOtpReady] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [useLocalOnly, setUseLocalOnly] = useState(!isFirebaseConfigured());
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [showBackOnline, setShowBackOnline] = useState(false);
  const [failedText, setFailedText] = useState(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [panSaving, setPanSaving] = useState(false);
  const [panError, setPanError] = useState('');
  const [panSaved, setPanSaved] = useState(false);
  const [mfcReturn] = useState(readMfcReturn);
  const [mfcResult, setMfcResult] = useState(null);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const wasLoadingRef = useRef(false);
  const queuedRef = useRef(null);
  const sendMessageRef = useRef(null);

  const focusChatInput = useCallback(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, phase, failedText, isOnline, showBackOnline]);

  useEffect(() => {
    if (phase === 'chat') focusChatInput();
  }, [phase, focusChatInput]);

  useEffect(() => {
    if (wasLoadingRef.current && !isLoading) focusChatInput();
    wasLoadingRef.current = isLoading;
  }, [isLoading, focusChatInput]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setShowBackOnline(true);
      const queued = queuedRef.current;
      queuedRef.current = null;
      if (queued && sendMessageRef.current) {
        sendMessageRef.current(queued, { alreadyShown: true, persistUser: true });
      }
      window.setTimeout(() => setShowBackOnline(false), 4000);
    };
    const onOffline = () => {
      setIsOnline(false);
      setShowBackOnline(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (phase !== 'chat' || !phone) return undefined;

    if (useLocalOnly) {
      setMessages(loadPhoneMessages(phone));
      return undefined;
    }

    const unsub = subscribeToPhoneChat(
      phone,
      (nextMessages) => {
        const formatted = nextMessages.map((m) => ({
          id: m.id,
          role: normalizeMessageRole(m.role),
          content: m.content,
        }));
        setMessages((prev) => {
          const matched = new Set();
          const pending = prev.filter((m) => {
            if (!m.pending) return false;
            const idx = formatted.findIndex(
              (s, i) => !matched.has(i) && s.role === m.role && s.content === m.content
            );
            if (idx === -1) return true;
            matched.add(idx);
            return false;
          });
          return [...formatted, ...pending];
        });
        savePhoneMessages(phone, formatted);
      },
      (err) => {
        console.warn('Firestore unavailable, using local chat storage:', err);
        setUseLocalOnly(true);
        setMessages(loadPhoneMessages(phone));
      }
    );

    return unsub;
  }, [phase, phone, useLocalOnly]);

  useEffect(() => {
    if (phase === 'chat' && phone && useLocalOnly) {
      savePhoneMessages(phone, messages);
    }
  }, [messages, phone, phase, useLocalOnly]);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
      return;
    }
    window.parent.postMessage({ type: 'lamf-chatbot-close' }, '*');
  }, [onClose]);

  useEffect(() => {
    if (phase !== 'otp' || !otpChallenge) return undefined;
    setResendWait(30);
    const id = window.setInterval(() => {
      setResendWait((seconds) => (seconds > 0 ? seconds - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase, otpChallenge]);

  const openVerifiedChat = (normalized) => {
    const stored = setStoredPhone(normalized);
    markPhoneOtpVerified();
    setOtpError('');
    setPhoneError('');
    setSkipOtpReady(false);
    setPhone(stored);
    setPhase('chat');
    if (!useLocalOnly) {
      recordApplyConsent(stored).catch((err) => {
        console.warn('Failed to save apply consent:', err);
      });
    }
  };

  const handleContinue = async (e) => {
    e.preventDefault();
    if (otpBusy) return;
    if (!agreed) {
      setPhoneError('Please agree to the T&C and Privacy Policy to continue');
      return;
    }
    if (!isValidIndianPhone(phoneInput)) {
      setPhoneError('Enter a valid 10-digit Indian mobile number');
      return;
    }
    const normalized = normalizePhone(phoneInput);
    if (skipOtpReady) {
      openVerifiedChat(normalized);
      return;
    }
    setPhoneError('');
    setOtpBusy(true);
    try {
      const { challenge } = await requestPhoneOtp(normalized);
      setPendingPhone(normalized);
      setOtpChallenge(challenge);
      setOtpInput('');
      setOtpError('');
      setSkipOtpReady(false);
      setPhase('otp');
    } catch (err) {
      setPendingPhone(normalized);
      setSkipOtpReady(true);
      setPhoneError(err.message || 'Could not send the OTP. Please try again.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (otpBusy) return;
    const code = otpInput.replace(/\D/g, '');
    if (code.length !== 4) return;
    if (code === TEST_OTP) {
      openVerifiedChat(pendingPhone);
      return;
    }
    setOtpBusy(true);
    setOtpError('');
    try {
      await verifyPhoneOtp(pendingPhone, code, otpChallenge);
      openVerifiedChat(pendingPhone);
    } catch (err) {
      setOtpError(err.message || 'Incorrect OTP. Please try again.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleResendOtp = async () => {
    if (otpBusy || resendWait > 0 || !pendingPhone) return;
    setOtpBusy(true);
    setOtpError('');
    try {
      const { challenge } = await requestPhoneOtp(pendingPhone);
      setOtpChallenge(challenge);
      setOtpInput('');
    } catch (err) {
      setOtpError(err.message || 'Could not send the OTP. Please try again.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleNewChat = () => {
    clearStoredPhone();
    setPhone(null);
    setPhoneInput('');
    setPendingPhone('');
    setOtpInput('');
    setOtpError('');
    setOtpChallenge('');
    setOtpBusy(false);
    setResendWait(0);
    setSkipOtpReady(false);
    setMessages([]);
    setPhoneError('');
    setAgreed(false);
    setFailedText(null);
    setApplyOpen(false);
    setPanSaved(false);
    queuedRef.current = null;
    setPhase('welcome');
  };

  const persistMessage = useCallback(
    async (role, content, sources = []) => {
      if (useLocalOnly || !phone) return;
      try {
        await addPhoneMessage(phone, role, content, sources);
      } catch (err) {
        console.warn('Failed to save message to Firestore:', err);
        setUseLocalOnly(true);
      }
    },
    [phone, useLocalOnly]
  );

  const sendMessage = useCallback(
    async (text, options = {}) => {
      const trimmed = text.trim();
      if (!trimmed || isLoading || !phone) return;

      const alreadyShown = Boolean(options.alreadyShown);
      if (!alreadyShown) {
        const userMsg = { id: `u-${Date.now()}`, role: 'user', content: trimmed, pending: true };
        setMessages((prev) => [...prev, userMsg]);
        setInput('');
        setPanSaved(false);
      }
      setFailedText(null);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        queuedRef.current = trimmed;
        setIsOnline(false);
        return;
      }

      setIsLoading(true);

      try {
        if (!useLocalOnly && (!alreadyShown || options.persistUser)) {
          await persistMessage('user', trimmed);
        }

        if (detectOutOfScopeQuestion(trimmed)) {
          const reply = getOutOfScopeMessage();
          if (!useLocalOnly) await persistMessage('assistant', reply);
          setMessages((prev) =>
            appendIfNew(prev, { id: `a-${Date.now()}`, role: 'assistant', content: reply, pending: true })
          );
          return;
        }

        const prior = messages.filter((m) => m.role === 'user' || m.role === 'assistant');
        const last = prior[prior.length - 1];
        const historySource =
          last && last.role === 'user' && last.content === trimmed
            ? prior
            : [...prior, { role: 'user', content: trimmed }];
        const history = historySource.map((m) => ({ role: m.role, content: m.content }));
        const { answer } = await sendEmbedChatMessage(trimmed, history, phone);
        setMessages((prev) =>
          appendIfNew(prev, { id: `a-${Date.now()}`, role: 'assistant', content: answer, pending: true })
        );
      } catch (err) {
        console.warn('Chat reply failed:', err);
        setFailedText(trimmed);
      } finally {
        setIsLoading(false);
      }
    },
    [isLoading, messages, phone, useLocalOnly, persistMessage]
  );

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const handleSubmit = (e) => {
    e.preventDefault();
    sendMessage(input);
  };

  useEffect(() => {
    if (!mfcReturn) return;
    const params = new URLSearchParams(window.location.search);
    ['status', 'type', 'reqId', 'code', 'message', 'traceId'].forEach((key) => params.delete(key));
    const query = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);

    const fallback = mfcReturn.status === 'success';
    const ticket = readMfcTicket();
    sessionStorage.removeItem(MFC_TICKET_KEY);
    if (!ticket || !phone) {
      setMfcResult({ passed: fallback, message: mfcReturn.message });
      return;
    }
    reportMfResult(phone, ticket, mfcReturn.status, mfcReturn.reqId)
      .then(({ passed }) => setMfcResult({ passed: Boolean(passed), message: mfcReturn.message }))
      .catch(() => setMfcResult({ passed: fallback, message: mfcReturn.message }));
    // Runs once for the return visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addAssistantNote = useCallback(async (note) => {
    if (!useLocalOnly && phone) await persistMessage('assistant', note);
    setMessages((prev) =>
      appendIfNew(prev, {
        id: `note-${Date.now()}`,
        role: 'assistant',
        content: note,
        pending: !useLocalOnly,
      })
    );
  }, [persistMessage, phone, useLocalOnly]);

  const handleSavePan = async (pan, meta = {}) => {
    setPanSaving(true);
    setPanError('');
    try {
      if (!useLocalOnly && phone) {
        await recordPanForCreditLimit(phone, pan, meta);
      }
      const started = await requestMfCas(phone, pan);
      sessionStorage.setItem(MFC_TICKET_KEY, JSON.stringify({ ticket: started.ticket }));
      const note =
        'Your PAN was verified through DigiLocker. Continue on MF Central and enter the OTP sent to the mobile number registered with your mutual funds.';
      await addAssistantNote(note);
      setPanSaved(true);
      setApplyOpen(false);
      redirectToMfCentral(started.redirectUrl);
    } catch (err) {
      setPanError(err.message || 'Could not open MF Central. Please try again.');
    } finally {
      setPanSaving(false);
    }
  };

  const handleMfcRetry = () => {
    setMfcResult(null);
    setPanSaved(false);
    setPanError('');
    if (phase === 'chat') setApplyOpen(true);
  };

  const lastUserText = latestUserQuestion(messages);
  const lastMessage = messages[messages.length - 1];
  const showApplyCta =
    phase === 'chat' &&
    !isLoading &&
    !failedText &&
    !panSaved &&
    lastMessage?.role === 'assistant' &&
    !String(lastMessage.content || '').startsWith('Your PAN was verified') &&
    shouldOfferLamfApply(lastUserText);

  const widgetClass = [
    'embed-widget',
    standalone ? 'embed-widget--standalone' : 'embed-widget--frame',
  ].join(' ');

  return (
    <div className={widgetClass}>
      <WidgetHeader
        onClose={handleClose}
        onNewChat={handleNewChat}
        showNewChat={phase === 'chat'}
      />

      {phase === 'welcome' || phase === 'otp' ? (
        <div className="embed-widget-welcome-screen">
          <div className="embed-welcome-card">
            {phase === 'welcome' ? (
              <>
                <h2>Enter your mutual fund linked mobile number</h2>
                <p>We’ll send a one-time code to confirm it’s you.</p>
                <form onSubmit={handleContinue}>
                  <label className="embed-field-label" htmlFor="lamf-phone">
                    Mobile number
                  </label>
                  <div className={`embed-field${phoneError ? ' embed-field--error' : ''}`}>
                    <span className="embed-field-prefix">+91</span>
                    <input
                      id="lamf-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      placeholder="98765 43210"
                      value={phoneInput}
                      onChange={(e) => {
                        setPhoneInput(e.target.value);
                        if (phoneError) setPhoneError('');
                        if (skipOtpReady) setSkipOtpReady(false);
                      }}
                      aria-invalid={Boolean(phoneError)}
                    />
                  </div>
                  <label className="embed-consent">
                    <input
                      type="checkbox"
                      checked={agreed}
                      onChange={(e) => {
                        setAgreed(e.target.checked);
                        if (phoneError) setPhoneError('');
                      }}
                    />
                    <span>
                      By proceeding, I agree to{' '}
                      <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
                        T&C
                      </a>{' '}
                      and{' '}
                      <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
                        Privacy Policy
                      </a>{' '}
                      of Shriram Credit
                    </span>
                  </label>
                  {phoneError && <p className="embed-welcome-error">{phoneError}</p>}
                  {skipOtpReady && (
                    <p className="embed-test-note">Press Continue again to skip OTP verification.</p>
                  )}
                  <button type="submit" disabled={!agreed || otpBusy}>
                    {otpBusy ? 'Sending…' : 'Continue'}
                  </button>
                </form>
              </>
            ) : (
              <>
                <h2>Enter the code</h2>
                <p>
                  Sent by SMS to <strong>{formatPhoneDisplay(pendingPhone)}</strong>.
                </p>
                <p className="embed-test-banner">Test mode: enter 0000 as the OTP for now.</p>
                <form onSubmit={handleVerifyOtp}>
                  <label className="embed-field-label" htmlFor="lamf-otp">
                    4-digit code
                  </label>
                  <div className={`embed-field embed-field--code${otpError ? ' embed-field--error' : ''}`}>
                    <input
                      id="lamf-otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="••••"
                      maxLength={4}
                      value={otpInput}
                      onChange={(e) => {
                        setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                        if (otpError) setOtpError('');
                      }}
                      aria-invalid={Boolean(otpError)}
                      autoFocus
                    />
                  </div>
                  {otpError && <p className="embed-welcome-error">{otpError}</p>}
                  <button type="submit" disabled={otpInput.length !== 4 || otpBusy}>
                    {otpBusy ? 'Verifying…' : 'Verify'}
                  </button>
                </form>
                <div className="embed-otp-links">
                  <button
                    type="button"
                    className="embed-otp-back"
                    onClick={handleResendOtp}
                    disabled={otpBusy || resendWait > 0}
                  >
                    {resendWait > 0 ? `Resend OTP in ${resendWait}s` : 'Resend OTP'}
                  </button>
                  <button
                    type="button"
                    className="embed-otp-back"
                    onClick={() => {
                      setOtpError('');
                      setOtpInput('');
                      setPhase('welcome');
                    }}
                    disabled={otpBusy}
                  >
                    Change number
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="embed-widget-messages">
            {phone && (
              <div className="embed-session-note">
                <span>Verified {formatPhoneDisplay(phone)}</span>
                <span aria-hidden="true">·</span>
                <span>Chat saved on this device</span>
              </div>
            )}
            {!messages.length && !isLoading && (
              <div className="embed-empty">
                <p className="embed-empty-title">Ask about your loan against mutual funds</p>
                <p>Eligibility, interest rate, fees, LTV, repayment, or how to apply.</p>
              </div>
            )}
            {messages.map((msg, index) => {
              const hideApplyLink =
                showApplyCta && msg.role === 'assistant' && index === messages.length - 1;
              return (
                <EmbedBubble
                  key={msg.id}
                  role={msg.role}
                  content={hideApplyLink ? stripApplyInvitation(msg.content) : msg.content}
                />
              );
            })}
            {!isOnline && (
              <div className="embed-notice embed-notice--offline">
                You are offline. Messages will send once you are back.
              </div>
            )}
            {isLoading && <EmbedBubble role="assistant" isLoading />}
            {showApplyCta && (
              <div className="embed-apply-cta">
                <p>Ready to check your credit limit?</p>
                <button type="button" onClick={() => { setPanError(''); setApplyOpen(true); }}>
                  Apply now
                </button>
              </div>
            )}
            {failedText && <FailedReply onRetry={() => sendMessage(failedText, { alreadyShown: true })} />}
            {showBackOnline && isOnline && <div className="embed-notice embed-notice--online">Back online.</div>}
            <div ref={bottomRef} />
          </div>

          <form className="embed-widget-input" onSubmit={handleSubmit}>
            <div className="embed-composer">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about your loan"
                autoComplete="off"
                autoFocus
              />
              <button type="submit" disabled={isLoading || !input.trim()} aria-label="Send">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M8 13V3M3.5 7.5L8 3l4.5 4.5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
            <p className="embed-disclaimer">Never share your OTP, PIN, or password in this chat.</p>
          </form>
        </>
      )}
      {applyOpen && (
        <CreditLimitPopup
          phone={phone}
          saving={panSaving}
          error={panError}
          onClose={() => setApplyOpen(false)}
          onSubmit={handleSavePan}
        />
      )}
      {mfcResult && (
        <MfcResultPopup
          result={mfcResult}
          onRetry={handleMfcRetry}
          onClose={() => setMfcResult(null)}
        />
      )}
    </div>
  );
}
