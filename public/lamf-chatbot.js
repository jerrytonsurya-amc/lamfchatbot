(function () {
  if (window.__LAMF_CHATBOT_LOADED__) return;
  window.__LAMF_CHATBOT_LOADED__ = true;

  var BOT_ICON =
    '<span class="folio-launcher-face">' +
    '<span class="folio-eye"></span><span class="folio-eye"></span>' +
    '</span>' +
    '<span class="folio-launcher-label">Ask Folio</span>';

  var CLOSE_ICON =
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '</svg>';

  function init() {
    if (!document.body || document.getElementById('lamf-chatbot-launcher')) return;

    var config = window.LAMF_CHATBOT_CONFIG || {};
    var scriptEl = document.currentScript;
    var scriptOrigin = scriptEl && scriptEl.src ? new URL(scriptEl.src).origin : '';
    var baseUrl = (config.baseUrl || scriptOrigin || window.location.origin || '').replace(/\/$/, '');
    var embedUrl = (config.embedUrl || baseUrl + '/embed').replace(/\/$/, '');
    var zIndex = config.zIndex || 2147483000;
    var panelWidth = config.width || 400;
    var panelHeight = config.height || 620;

    var launcher = document.createElement('div');
    launcher.id = 'lamf-chatbot-launcher';
    launcher.innerHTML =
      '<style>' +
      '#lamf-chatbot-launcher{position:fixed;bottom:24px;right:24px;z-index:' +
      zIndex +
      ';font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}' +
      '#lamf-chatbot-btn{border:none;background:transparent;padding:0;cursor:pointer;color:#fff;' +
      'display:flex;flex-direction:column;align-items:center;gap:8px}' +
      '#lamf-chatbot-btn .folio-launcher-face{width:56px;height:56px;border-radius:50%;display:flex;' +
      'align-items:center;justify-content:center;gap:7px;background:#f5c400;' +
      'box-shadow:0 1px 2px rgba(22,21,15,.12),0 6px 16px rgba(22,21,15,.14);transition:transform .15s ease}' +
      '#lamf-chatbot-btn:hover .folio-launcher-face{transform:translateY(-2px)}' +
      '#lamf-chatbot-btn .folio-eye{width:6px;height:10px;border-radius:999px;background:#16150f;' +
      'transform-origin:center;animation:folio-blink 6s ease-in-out infinite}' +
      '#lamf-chatbot-btn .folio-launcher-label{background:#16150f;color:#fff;font-size:13px;font-weight:600;' +
      'padding:7px 12px;border-radius:8px;line-height:1;box-shadow:0 4px 12px rgba(22,21,15,.14)}' +
      '#lamf-chatbot-btn.is-open{width:48px;height:48px;border-radius:50%;background:#16150f;' +
      'justify-content:center;box-shadow:0 6px 16px rgba(22,21,15,.2)}' +
      '#lamf-chatbot-btn.is-open .folio-launcher-face,#lamf-chatbot-btn.is-open .folio-launcher-label{display:none}' +
      '#lamf-chatbot-btn svg{width:22px;height:22px;display:block}' +
      '@keyframes folio-blink{0%,46%,50%,100%{transform:scaleY(1)}48%{transform:scaleY(.15)}}' +
      '@media (prefers-reduced-motion:reduce){#lamf-chatbot-btn .folio-eye{animation:none}}' +
      '#lamf-chatbot-panel-wrap{position:fixed;bottom:148px;right:24px;width:' +
      panelWidth +
      'px;height:' +
      panelHeight +
      'px;max-width:calc(100vw - 32px);max-height:calc(100vh - 120px);' +
      'z-index:' +
      (zIndex + 1) +
      ';pointer-events:none;opacity:0;transform:translateY(16px) scale(.98);' +
      'transition:opacity .25s ease,transform .25s ease}' +
      '#lamf-chatbot-panel-wrap.open{pointer-events:auto;opacity:1;transform:translateY(0) scale(1)}' +
      '#lamf-chatbot-panel{width:100%;height:100%;border:1px solid #e8e5de;border-radius:16px;' +
      'box-shadow:0 1px 2px rgba(22,21,15,.04),0 16px 40px rgba(22,21,15,.14);' +
      'overflow:hidden;background:#fbfaf7;display:block}' +
      '@media(max-width:480px){#lamf-chatbot-panel-wrap{bottom:0;right:0;left:0;width:100%;max-width:100%;' +
      'height:100%;max-height:100%;transform:translateY(100%)}' +
      '#lamf-chatbot-panel-wrap.open{transform:translateY(0)}' +
      '#lamf-chatbot-panel{border-radius:0}}' +
      '</style>' +
      '<button id="lamf-chatbot-btn" type="button" aria-label="Ask Folio" aria-expanded="false">' +
      BOT_ICON +
      '</button>' +
      '<div id="lamf-chatbot-panel-wrap" aria-hidden="true">' +
      '<iframe id="lamf-chatbot-panel" title="Shriram Credit LAMF Support" allow="clipboard-write"></iframe>' +
      '</div>';

    document.body.appendChild(launcher);

    var btn = document.getElementById('lamf-chatbot-btn');
    var panelWrap = document.getElementById('lamf-chatbot-panel-wrap');
    var panel = document.getElementById('lamf-chatbot-panel');
    var isOpen = false;
    var iframeLoaded = false;

    function loadIframe() {
      if (iframeLoaded) return;
      panel.src = embedUrl;
      iframeLoaded = true;
    }

    function setOpen(open) {
      isOpen = open;
      panelWrap.classList.toggle('open', open);
      panelWrap.setAttribute('aria-hidden', open ? 'false' : 'true');
      btn.classList.toggle('is-open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-label', open ? 'Close chat support' : 'Ask Folio');
      btn.innerHTML = open ? CLOSE_ICON : BOT_ICON;

      if (open) {
        loadIframe();
      }
    }

    btn.addEventListener('click', function () {
      setOpen(!isOpen);
    });

    window.addEventListener('message', function (event) {
      if (!event.data) return;
      if (event.data.type === 'lamf-chatbot-close') {
        setOpen(false);
        return;
      }
      if (event.data.type === 'lamf-chatbot-redirect' && typeof event.data.url === 'string') {
        try {
          var next = new URL(event.data.url);
          var mfcHost = next.hostname === 'mfcentral.com' || next.hostname.endsWith('.mfcentral.com');
          var dashboardHost = next.hostname === 'lamf.shriramcredit.in';
          if ((mfcHost || dashboardHost) && next.protocol === 'https:') {
            window.location.assign(next.href);
          }
        } catch (e) {
          /* ignore an invalid redirect */
        }
      }
    });

    window.LAMF_CHATBOT = {
      open: function () {
        setOpen(true);
      },
      close: function () {
        setOpen(false);
      },
      toggle: function () {
        setOpen(!isOpen);
      },
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
