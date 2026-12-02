import { validateField, validateForm } from './form-validation.ts';
import { isOnline } from './network.ts';

let captchaLoaded = false;
let captchaLoading: Promise<void> | null = null;

export function ensureCaptcha(container: HTMLElement | null, siteKey: string): Promise<void> {
  if (captchaLoaded && (window as any).hcaptcha) return Promise.resolve();
  if (captchaLoading) return captchaLoading;
  captchaLoading = new Promise<void>((resolve, reject) => {
    if (!document.querySelector('script[data-hcaptcha]')) {
      const s = document.createElement('script');
      s.src = 'https://js.hcaptcha.com/1/api.js';
      s.async = true;
      s.defer = true;
      s.setAttribute('data-hcaptcha', '1');
      s.onerror = () => { captchaLoading = null; reject(new Error('load failed')); };
      s.onload = () => {
        // wait for hcaptcha global
        const check = () => {
          if ((window as any).hcaptcha) { captchaLoaded = true; resolve(); }
          else setTimeout(check, 50);
        };
        check();
      };
      document.head.appendChild(s);
    }
    // render widget if container
    if (container && siteKey && !(container as any).dataset.rendered) {
      (container as any).dataset.rendered = '1';
      // hCaptcha auto-renders via data-sitekey? Use explicit render when ready
      const tryRender = () => {
        if ((window as any).hcaptcha) {
          try { (window as any).hcaptcha.render(container, { sitekey: siteKey }); } catch {}
          captchaLoaded = true;
          resolve();
        } else setTimeout(tryRender, 50);
      };
      tryRender();
    }
  });
  return captchaLoading;
}

const FIELD_IDS: Record<string, string> = {
  name: 'contact-name',
  contact: 'contact-contact',
  message: 'contact-message',
  consent: 'contact-consent',
};

function errorSpanId(field: string): string {
  return field === 'contact' ? 'contact-field-error' : `${field}-error`;
}

function ensureErrorSpan(input: HTMLElement, field: string): HTMLSpanElement {
  let span = document.getElementById(errorSpanId(field)) as HTMLSpanElement | null;
  if (!span) {
    span = document.createElement('span');
    span.className = 'contact-field-error';
    span.id = errorSpanId(field);
    input.insertAdjacentElement('afterend', span);
  }
  return span;
}

function setError(field: string, message: string | null, key?: string): void {
  const input = document.getElementById(FIELD_IDS[field]) as HTMLElement | null;
  if (!input) return;
  const span = ensureErrorSpan(input, field);
  if (message) {
    span.textContent = message;
    if (key) span.dataset.formMessage = key;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', span.id);
  } else {
    span.textContent = '';
    delete span.dataset.formMessage;
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
}

export function wireForm(form: HTMLFormElement, t: (key: string) => string): void {
  form.setAttribute('novalidate', '');
  const fields = ['name', 'contact', 'message'];
  FIELD_IDS.captcha = 'hcaptcha-container';
  for (const f of fields) {
    const input = document.getElementById(FIELD_IDS[f]) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!input) continue;
    ensureErrorSpan(input, f);
    const handler = () => {
      const consent = document.getElementById(FIELD_IDS.consent) as HTMLInputElement;
      const result = validateField(f, (input as any).value, consent.checked);
      if (result.ok) {
        setError(f, null);
      } else {
        setError(f, t(result.messageKey), result.messageKey);
      }
    };
    input.addEventListener('blur', handler);
    input.addEventListener('input', handler);
  }
  const consent = document.getElementById(FIELD_IDS.consent) as HTMLInputElement | null;
  if (consent) {
    ensureErrorSpan(consent, 'consent');
    const handler = () => {
      const result = validateField('consent', '', consent.checked);
      if (result.ok) setError('consent', null);
      else setError('consent', t(result.messageKey), result.messageKey);
    };
    consent.addEventListener('change', handler);
  }

  const successEl = document.getElementById('contact-success') as HTMLElement | null;
  const errorEl = document.getElementById('contact-error') as HTMLElement | null;
  const retryBtn = errorEl?.querySelector('button') as HTMLButtonElement | null;
  const submitBtn = form.querySelector('button[type="submit"]') as HTMLButtonElement | null;

  let sending = false;

  const section = form.closest('section') as HTMLElement | null;
  const siteKey = form.getAttribute('data-hcaptcha-site-key') || '';
  const captchaContainer = document.getElementById('hcaptcha-container');
  const triggerCaptcha = () => { ensureCaptcha(captchaContainer, siteKey).catch(() => {}); };
  if (section && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        triggerCaptcha();
        io.disconnect();
      }
    });
    io.observe(section);
  }
  for (const f of fields) {
    const input = document.getElementById(FIELD_IDS[f]);
    if (input) input.addEventListener('focus', triggerCaptcha, { once: true });
  }
  const consentEl = document.getElementById(FIELD_IDS.consent);
  if (consentEl) consentEl.addEventListener('focus', triggerCaptcha, { once: true });

  async function submitForm() {
    if (sending) return;
    const values = {
      name: (document.getElementById(FIELD_IDS.name) as HTMLInputElement).value,
      contact: (document.getElementById(FIELD_IDS.contact) as HTMLInputElement).value,
      message: (document.getElementById(FIELD_IDS.message) as HTMLTextAreaElement).value,
      consentChecked: (document.getElementById(FIELD_IDS.consent) as HTMLInputElement).checked,
    };
    const result = validateForm(values);
    for (const f of ['name', 'contact', 'message', 'consent']) setError(f, null);
    if (!result.ok) {
      setError(result.field, t(result.messageKey), result.messageKey);
      const input = document.getElementById(FIELD_IDS[result.field]);
      if (input) (input as HTMLElement).focus();
      return;
    }
    if (!isOnline()) {
      showError('network');
      return;
    }
    // ensure captcha loaded
    try {
      await ensureCaptcha(captchaContainer, siteKey);
    } catch {
      setSending(false); sending = false; showError('network'); return;
    }
    const token = (captchaContainer?.querySelector('textarea[name=\"h-captcha-response\"]') as HTMLTextAreaElement | null)?.value
      || (window as any).hcaptcha?.getResponse?.() || '';
    if (!token) {
      setError('captcha', t('form.error.captcha'), 'form.error.captcha');
      const el = document.getElementById(FIELD_IDS.captcha);
      if (el) (el as HTMLElement).focus();
      return;
    }
    // sending state
    sending = true;
    setSending(true);
    const endpoint = form.getAttribute('data-endpoint') || form.action;
    const accessKey = form.getAttribute('data-access-key') || '';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const body: Record<string, string> = {
        access_key: accessKey,
        name: values.name,
        message: values.message,
      };
      // contact field may be email or phone; include as email if looks like email else phone
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.contact)) body.email = values.contact;
      else body.phone = values.contact;
       const company = (document.getElementById('contact-company') as HTMLInputElement | null)?.value;
       if (company) body.company = company;
       body['h-captcha-response'] = token;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      let json: any = null;
      try { json = await res.json(); } catch { json = null; }
      if (res.ok && json && json.success === true) {
        // sent
        setSending(false);
        sending = false;
        // clear fields
        (document.getElementById(FIELD_IDS.name) as HTMLInputElement).value = '';
        (document.getElementById(FIELD_IDS.contact) as HTMLInputElement).value = '';
        (document.getElementById(FIELD_IDS.message) as HTMLTextAreaElement).value = '';
        const consentEl = document.getElementById(FIELD_IDS.consent) as HTMLInputElement;
        if (consentEl) consentEl.checked = false;
        const companyEl = document.getElementById('contact-company') as HTMLInputElement | null;
        if (companyEl) companyEl.value = '';
        if (successEl) {
          successEl.hidden = false;
          successEl.textContent = t('form.sent').replace('{NAME}', values.name);
          successEl.dataset.formMessage = 'form.sent';
          successEl.dataset.formName = values.name;
          successEl.focus();
        }
        if (errorEl) errorEl.hidden = true;
      } else {
        setSending(false);
        sending = false;
        showError('provider');
      }
    } catch (err) {
      clearTimeout(timeout);
      setSending(false);
      sending = false;
      showError('network');
    }
  }

  function setSending(on: boolean) {
    if (submitBtn) {
      submitBtn.disabled = on;
      submitBtn.setAttribute('aria-busy', on ? 'true' : 'false');
      submitBtn.textContent = on ? t('form.sending') : t('form.submit');
    }
    for (const f of ['name', 'contact', 'message', 'consent']) {
      const el = document.getElementById(FIELD_IDS[f]) as HTMLElement | null;
      if (el) {
        if (on) el.setAttribute('readonly', '');
        else el.removeAttribute('readonly');
      }
    }
    const companyEl = document.getElementById('contact-company') as HTMLElement | null;
    if (companyEl) {
      if (on) companyEl.setAttribute('readonly', '');
      else companyEl.removeAttribute('readonly');
    }
  }

  function showError(code: 'network' | 'provider') {
    if (errorEl) {
      errorEl.hidden = false;
      const msg = errorEl.querySelector('.contact-error-message');
      if (msg instanceof HTMLElement) {
        msg.dataset.formMessage = code === 'network' ? 'form.error.network' : 'form.error.provider';
        msg.textContent = t(msg.dataset.formMessage);
      }
    }
    if (successEl) successEl.hidden = true;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitForm();
  });

  retryBtn?.addEventListener('click', () => {
    if (errorEl) errorEl.hidden = true;
    submitForm();
  });
  form.ownerDocument.addEventListener('film-language-change', () => {
    form.ownerDocument.querySelectorAll<HTMLElement>('[data-form-message]').forEach(node => {
      node.textContent = t(node.dataset.formMessage!).replace('{NAME}', node.dataset.formName ?? '');
    });
    if (sending && submitBtn) submitBtn.textContent = t('form.sending');
  });
}
