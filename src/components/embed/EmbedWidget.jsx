import { useState, useRef, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { requestPhoneOtp, requestSsoLogin, sendEmbedChatMessage, verifyPhoneOtp } from '../../lib/embedApi';
import {
  subscribeToPhoneChat,
  addPhoneMessage,
  recordApplyConsent,
  isFirebaseConfigured,
} from '../../lib/firebase.js';
import { loadPhoneMessages, savePhoneMessages } from '../../lib/phoneChatStorage.js';
import {
  getVerifiedPhone,
  setStoredPhone,
  clearStoredPhone,
  markPhoneOtpVerified,
  setSsoSession,
  getSsoSession,
  isValidIndianPhone,
  normalizePhone,
  formatPhoneDisplay,
} from '../../lib/phoneSession.js';
import { detectOutOfScopeQuestion, getOutOfScopeMessage, shouldOfferLamfApply, stripApplyInvitation } from '../../../shared/companyGuard.js';
import { normalizeMessageRole } from '../../../shared/messageRole.js';
import './EmbedWidget.css';

const TEST_OTP = '0000';
const LAMF_APPLY_URL = 'https://lamf.shriramcredit.in/?utm_source=aira&utm_medium=chatbot&utm_campaign=aira';

let consentSdkPromise = null;

function loadConsentSdk(url) {
  if (typeof window !== 'undefined' && window.ConsentOne) return Promise.resolve();
  if (!consentSdkPromise) {
    consentSdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        consentSdkPromise = null;
        reject(new Error('Could not load the terms notice.'));
      };
      document.head.appendChild(script);
    });
  }
  return consentSdkPromise;
}

function ConsentOneBox({ sessionRef, mobileReady, onAccepted, onCleared, onError }) {
  const boxRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const box = boxRef.current;
    if (!sessionRef.current) sessionRef.current = `aira-${Date.now().toString(36)}`;

    (async () => {
      try {
        const configRes = await fetch('/api/consent/config');
        const config = await configRes.json().catch(() => ({}));
        if (!configRes.ok) throw new Error(config.error || 'Could not load the terms notice.');
        const origin = window.location.origin;
        await loadConsentSdk(`${origin}${config.sdkPath}`);
        if (cancelled || !box || typeof window.ConsentOne?.attach !== 'function') return;
        window.ConsentOne.attach(box, {
          apiBase: `${origin}${config.apiBasePath}`,
          apiKey: config.apiKey,
          consentId: config.consentId,
          customerId: () => document.getElementById('mobile')?.value || '',
          mobile: () => document.getElementById('mobile')?.value || '',
          customerToken: (mobile) => {
            const params = new URLSearchParams({
              mobile,
              otp_ref: sessionRef.current || `aira-${mobile}`,
            });
            return fetch(`/api/consent/token?${params.toString()}`).then((response) => {
              if (!response.ok) throw new Error('Could not start consent.');
              return response.text();
            });
          },
          onSuccess: (receipt) => onAccepted(receipt),
          onDismiss: () => onCleared(),
        });
      } catch (err) {
        if (!cancelled) onError(err.message || 'Could not load the terms notice.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sessionRef, onAccepted, onCleared, onError]);

  return (
    <label
      className="embed-consent"
      onClick={(event) => {
        if (mobileReady) return;
        event.preventDefault();
        onError('Enter your 10-digit mobile number first, then agree to the terms.');
      }}
    >
      <input ref={boxRef} id="consentCheckbox" type="checkbox" />
      <span>I agree to the terms and conditions</span>
    </label>
  );
}
const GREETING = 'Hi, I am Aira. Do you need any help?';
const PHONE_ASK = 'Please enter your mobile number to continue.';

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
          <h1>Aira</h1>
          <p>AI assistant</p>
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
  const [step, setStep] = useState(() => (getVerifiedPhone() ? 'chat' : 'talk'));
  const [phone, setPhone] = useState(() => getVerifiedPhone());
  const [phoneError, setPhoneError] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [numberConfirmed, setNumberConfirmed] = useState(false);
  const [pendingPhone, setPendingPhone] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpChallenge, setOtpChallenge] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [resendWait, setResendWait] = useState(0);
  const [skipOtpReady, setSkipOtpReady] = useState(false);
  const [messages, setMessages] = useState(() => (
    getVerifiedPhone() ? [] : [{ id: 'greet', role: 'assistant', content: GREETING, pending: true }]
  ));
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [useLocalOnly, setUseLocalOnly] = useState(!isFirebaseConfigured());
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [showBackOnline, setShowBackOnline] = useState(false);
  const [failedText, setFailedText] = useState(null);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const wasLoadingRef = useRef(false);
  const queuedRef = useRef(null);
  const sendMessageRef = useRef(null);
  const firstQuestionRef = useRef('');
  const consentReceiptRef = useRef(null);
  const consentSessionRef = useRef('');
  const [consentEpoch, setConsentEpoch] = useState(0);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const focusChatInput = useCallback(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, step, failedText, isOnline, showBackOnline]);

  useEffect(() => {
    focusChatInput();
  }, [step, focusChatInput]);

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
    if (step !== 'chat' || !phone) return undefined;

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
  }, [step, phone, useLocalOnly]);

  useEffect(() => {
    if (step === 'chat' && phone && useLocalOnly) {
      savePhoneMessages(phone, messages);
    }
  }, [messages, phone, step, useLocalOnly]);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
      return;
    }
    window.parent.postMessage({ type: 'lamf-chatbot-close' }, '*');
  }, [onClose]);

  useEffect(() => {
    if (step !== 'otp' || !otpChallenge) return undefined;
    setResendWait(30);
    const id = window.setInterval(() => {
      setResendWait((seconds) => (seconds > 0 ? seconds - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [step, otpChallenge]);

  const openVerifiedChat = (normalized) => {
    const stored = setStoredPhone(normalized);
    markPhoneOtpVerified();
    setOtpError('');
    setPhoneError('');
    setSkipOtpReady(false);
    setPhone(stored);
    setStep('chat');
    if (!useLocalOnly) {
      const receipt = consentReceiptRef.current;
      recordApplyConsent(stored, {
        referenceId: receipt?.reference_id || null,
        consentId: 'C000125',
      }).catch((err) => {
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
    if (!isValidIndianPhone(input)) {
      setPhoneError('Enter a valid 10-digit Indian mobile number');
      return;
    }
    const normalized = normalizePhone(input);
    if (skipOtpReady) {
      const question = firstQuestionRef.current;
      setSsoSession('');
      openVerifiedChat(normalized);
      setInput('');
      if (question && sendMessageRef.current) {
        sendMessageRef.current(question, { alreadyShown: true, persistUser: true, phone: normalized });
      }
      return;
    }
    setPhoneError('');
    setOtpBusy(true);
    try {
      const { challenge } = await requestPhoneOtp(normalized);
      setPendingPhone(normalized);
      setOtpChallenge(challenge);
      setOtpError('');
      setSkipOtpReady(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `otp-${Date.now()}`,
          role: 'assistant',
          content: `Enter the OTP sent to +91 ${normalized}.`,
        },
      ]);
      setInput('');
      setStep('otp');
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
    const code = input.replace(/\D/g, '');
    if (code.length !== 4) return;
    const question = firstQuestionRef.current;
    const finish = () => {
      openVerifiedChat(pendingPhone);
      setInput('');
      if (question && sendMessageRef.current) {
        sendMessageRef.current(question, { alreadyShown: true, persistUser: true, phone: pendingPhone });
      }
    };
    if (code === TEST_OTP) {
      setSsoSession('');
      finish();
      return;
    }
    setOtpBusy(true);
    setOtpError('');
    try {
      const verified = await verifyPhoneOtp(pendingPhone, code, otpChallenge);
      setSsoSession(verified.session || '');
      finish();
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
      setInput('');
    } catch (err) {
      setOtpError(err.message || 'Could not send the OTP. Please try again.');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleNewChat = () => {
    clearStoredPhone();
    setPhone(null);
    setPendingPhone('');
    setOtpError('');
    setOtpChallenge('');
    setOtpBusy(false);
    setResendWait(0);
    setSkipOtpReady(false);
    setMessages([{ id: 'greet', role: 'assistant', content: GREETING, pending: true }]);
    setPhoneError('');
    setAgreed(false);
    setNumberConfirmed(false);
    setFailedText(null);
    setInput('');
    firstQuestionRef.current = '';
    queuedRef.current = null;
    setStep('talk');
  };

  const persistMessage = useCallback(
    async (role, content, sources = [], activePhone = phone) => {
      if (useLocalOnly || !activePhone) return;
      try {
        await addPhoneMessage(activePhone, role, content, sources);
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
      const activePhone = options.phone || phone;
      if (!trimmed || isLoading || !activePhone) return;

      const alreadyShown = Boolean(options.alreadyShown);
      if (!alreadyShown) {
        const userMsg = { id: `u-${Date.now()}`, role: 'user', content: trimmed, pending: true };
        setMessages((prev) => [...prev, userMsg]);
        setInput('');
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
          await persistMessage('user', trimmed, [], activePhone);
        }

        if (detectOutOfScopeQuestion(trimmed)) {
          const reply = getOutOfScopeMessage();
          if (!useLocalOnly) await persistMessage('assistant', reply, [], activePhone);
          setMessages((prev) =>
            appendIfNew(prev, { id: `a-${Date.now()}`, role: 'assistant', content: reply, pending: true })
          );
          return;
        }

        const prior = messagesRef.current.filter((m) => m.role === 'user' || m.role === 'assistant');
        const last = prior[prior.length - 1];
        const historySource =
          last && last.role === 'user' && last.content === trimmed
            ? prior
            : [...prior, { role: 'user', content: trimmed }];
        const history = historySource.map((m) => ({ role: m.role, content: m.content }));
        const { answer } = await sendEmbedChatMessage(trimmed, history, activePhone);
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
    [isLoading, phone, useLocalOnly, persistMessage]
  );

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (step === 'talk') {
      const trimmed = input.trim();
      if (!trimmed) return;
      firstQuestionRef.current = trimmed;
      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: 'user', content: trimmed, pending: true },
        { id: `ask-${Date.now()}`, role: 'assistant', content: PHONE_ASK, pending: true },
      ]);
      setInput('');
      setStep('phone');
      return;
    }
    if (step === 'phone') {
      if (!numberConfirmed) {
        if (!isValidIndianPhone(input)) {
          setPhoneError('Enter a valid 10-digit Indian mobile number');
          return;
        }
        const normalized = normalizePhone(input);
        setPhoneError('');
        setInput(normalized);
        setNumberConfirmed(true);
        setMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: 'user', content: `+91 ${normalized}` },
          {
            id: `terms-${Date.now()}`,
            role: 'assistant',
            content: 'Please read and agree to the terms and conditions to continue.',
          },
        ]);
        return;
      }
      handleContinue(e);
      return;
    }
    if (step === 'otp') {
      handleVerifyOtp(e);
      return;
    }
    sendMessage(input);
  };

  const acceptConsent = useCallback((receipt) => {
    consentReceiptRef.current = receipt || null;
    setAgreed(true);
    setPhoneError('');
  }, []);

  const clearConsent = useCallback(() => {
    consentReceiptRef.current = null;
    setAgreed(false);
  }, []);

  const failConsent = useCallback((message) => {
    setAgreed(false);
    setPhoneError(message);
  }, []);

  const handleApply = useCallback(async () => {
    if (phone && !useLocalOnly) {
      const receipt = consentReceiptRef.current;
      recordApplyConsent(phone, {
        referenceId: receipt?.reference_id || null,
        consentId: 'C000125',
      }).catch((err) => {
        console.warn('Failed to record apply intent:', err);
      });
    }
    const session = getSsoSession();
    if (!phone || !session) {
      goToPage(LAMF_APPLY_URL);
      return;
    }
    try {
      const started = await requestSsoLogin(phone, session);
      goToPage(started.redirectUrl || LAMF_APPLY_URL);
    } catch (err) {
      console.warn('SSO login failed:', err);
      goToPage(LAMF_APPLY_URL);
    }
  }, [phone, useLocalOnly]);

  const lastUserText = latestUserQuestion(messages);
  const lastMessage = messages[messages.length - 1];
  const showApplyCta =
    step === 'chat' &&
    !isLoading &&
    !failedText &&
    lastMessage?.role === 'assistant' &&
    shouldOfferLamfApply(lastUserText);

  const widgetClass = [
    'embed-widget',
    standalone ? 'embed-widget--standalone' : 'embed-widget--frame',
  ].join(' ');
  const hasUserMessage = messages.some((message) => message.role === 'user');

  return (
    <div className={widgetClass}>
      <WidgetHeader
        onClose={handleClose}
        onNewChat={handleNewChat}
        showNewChat={hasUserMessage}
      />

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
                <button type="button" onClick={handleApply}>
                  Apply now
                </button>
              </div>
            )}
            {failedText && <FailedReply onRetry={() => sendMessage(failedText, { alreadyShown: true })} />}
            {showBackOnline && isOnline && <div className="embed-notice embed-notice--online">Back online.</div>}
            <div ref={bottomRef} />
          </div>

          <form className="embed-widget-input" onSubmit={handleSubmit}>
            {step === 'phone' && numberConfirmed && (
              <ConsentOneBox
                key={consentEpoch}
                sessionRef={consentSessionRef}
                mobileReady={input.length === 10}
                onAccepted={acceptConsent}
                onCleared={clearConsent}
                onError={failConsent}
              />
            )}
            {(step === 'phone' && phoneError) || (step === 'otp' && otpError) ? (
              <p className="embed-welcome-error">{step === 'phone' ? phoneError : otpError}</p>
            ) : null}
            {step === 'phone' && skipOtpReady && (
              <p className="embed-test-note">Press send again to continue without the SMS code.</p>
            )}
            {step === 'otp' && (
              <div className="embed-otp-links">
                <button type="button" className="embed-otp-back" onClick={handleResendOtp} disabled={otpBusy || resendWait > 0}>
                  {resendWait > 0 ? `Resend OTP in ${resendWait}s` : 'Resend OTP'}
                </button>
                <button
                  type="button"
                  className="embed-otp-back"
                  onClick={() => {
                    setOtpError('');
                    setInput('');
                    setAgreed(false);
                    setNumberConfirmed(false);
                    consentReceiptRef.current = null;
                    setStep('phone');
                  }}
                  disabled={otpBusy}
                >
                  Change number
                </button>
              </div>
            )}
            <div className={`embed-composer${step === 'phone' ? ' embed-composer--phone' : ''}`}>
              {step === 'phone' && <span className="embed-field-prefix">+91</span>}
              <input
                ref={inputRef}
                type={step === 'talk' || step === 'chat' ? 'text' : 'tel'}
                inputMode={step === 'otp' || step === 'phone' ? 'numeric' : 'text'}
                id={step === 'phone' ? 'mobile' : undefined}
                autoComplete={step === 'otp' ? 'one-time-code' : step === 'phone' ? 'tel-national' : 'off'}
                maxLength={step === 'otp' ? 4 : step === 'phone' ? 10 : undefined}
                value={input}
                onChange={(e) => {
                  const next = step === 'otp' || step === 'phone'
                    ? e.target.value.replace(/\D/g, '').slice(0, step === 'otp' ? 4 : 10)
                    : e.target.value;
                  setInput(next);
                  if (step === 'phone' && numberConfirmed && next !== input) {
                    consentReceiptRef.current = null;
                    setAgreed(false);
                    setNumberConfirmed(false);
                    setConsentEpoch((epoch) => epoch + 1);
                  }
                  if (phoneError) setPhoneError('');
                  if (otpError) setOtpError('');
                  if (skipOtpReady) setSkipOtpReady(false);
                }}
                placeholder={
                  step === 'phone' ? '10-digit mobile number'
                    : step === 'otp' ? '4-digit OTP'
                      : 'Ask about your loan'
                }
                autoFocus
              />
              <button
                type="submit"
                disabled={
                  isLoading
                  || otpBusy
                  || (step === 'phone' ? (numberConfirmed ? !agreed : input.length !== 10) : !input.trim())
                  || (step === 'otp' && input.length !== 4)
                }
                aria-label="Send"
              >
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
          </form>
      </>
    </div>
  );
}
