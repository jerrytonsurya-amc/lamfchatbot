import { useState, useRef, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { requestPhoneOtp, sendEmbedChatMessage, verifyPhoneOtp } from '../../lib/embedApi';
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
const MF_CENTRAL_URL = 'https://lamf-sdk.mfcentral.com/';

function redirectToMfCentral() {
  const url = MF_CENTRAL_URL;
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'lamf-chatbot-redirect', url }, '*');
    }
  } catch {
    /* parent may be cross-origin */
  }
  try {
    if (window.top && window.top !== window) {
      window.top.location.assign(url);
      return;
    }
  } catch {
    /* top window may be cross-origin */
  }
  window.location.assign(url);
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
          ×
        </button>
        <h2 id="credit-limit-title">Credit Limit Against Mutual Fund</h2>
        <p>
          Your PAN is verified through DigiLocker. Mutual fund holdings are then fetched from MF Central to determine
          the eligible credit limit and best loan offers.
        </p>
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
            {opening ? 'Opening DigiLocker…' : saving ? 'Saving…' : sdkReady ? 'Verify PAN' : 'Loading DigiLocker…'}
          </button>
        </form>
      </div>
    </div>
  );
}

function WidgetHeader({ onClose, onNewChat, showNewChat }) {
  return (
    <header className="embed-widget-header">
      <div className="embed-header-brand">
        <FolioFace />
        <div className="embed-header-copy">
          <h1>Folio</h1>
          <div className="embed-header-sub">
            <span>AI assistant</span>
            {showNewChat && (
              <button type="button" className="embed-new-chat" onClick={onNewChat}>
                New chat
              </button>
            )}
          </div>
        </div>
      </div>
      <button type="button" className="embed-widget-close" onClick={onClose} aria-label="Close chat">
        ×
      </button>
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

  const handleSavePan = async (pan, meta = {}) => {
    setPanSaving(true);
    setPanError('');
    try {
      if (!useLocalOnly && phone) {
        await recordPanForCreditLimit(phone, pan, meta);
      }
      const note =
        'Your PAN was verified through DigiLocker. Continue on MF Central to fetch your mutual fund holdings and see the credit limit.';
      if (!useLocalOnly && phone) {
        await persistMessage('assistant', note);
      }
      setPanSaved(true);
      setApplyOpen(false);
      setMessages((prev) =>
        appendIfNew(prev, {
          id: `pan-${Date.now()}`,
          role: 'assistant',
          content: note,
          pending: !useLocalOnly,
        })
      );
      redirectToMfCentral();
    } catch (err) {
      setPanError(err.message || 'Could not save your PAN. Please try again.');
    } finally {
      setPanSaving(false);
    }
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
                <h2>Enter your Mutual fund linked Mobile Number</h2>
                <form onSubmit={handleContinue}>
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="Mobile number"
                    value={phoneInput}
                    onChange={(e) => {
                      setPhoneInput(e.target.value);
                      if (phoneError) setPhoneError('');
                      if (skipOtpReady) setSkipOtpReady(false);
                    }}
                    aria-invalid={Boolean(phoneError)}
                  />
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
                <h2>Enter OTP</h2>
                <p>
                  Enter the 4-digit code sent by SMS to {formatPhoneDisplay(pendingPhone)} to open the chat.
                  For now, enter 0000 as the OTP.
                </p>
                <form onSubmit={handleVerifyOtp}>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="0000"
                    maxLength={4}
                    value={otpInput}
                    onChange={(e) => {
                      setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                      if (otpError) setOtpError('');
                    }}
                    aria-invalid={Boolean(otpError)}
                    autoFocus
                  />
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
              <div className="embed-notice">
                Number verified. This chat is saved to {formatPhoneDisplay(phone)} on this device.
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
                <p>If you are interested in moving forward, you can apply here</p>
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
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M22 2L11 13"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M22 2L15 22l-4-9-9-4 20-7z"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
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
    </div>
  );
}
