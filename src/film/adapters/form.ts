import { validateField, validateForm } from './form-validation.ts';
import { isOnline } from './network.ts';

const FIELD_IDS: Record<string, string> = {
  name: 'contact-name',
  contact: 'contact-contact',
  message: 'contact-message',
  consent: 'contact-consent',
};

function errorSpanId(field: string): string {
  return `${field}-error`;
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

function setError(field: string, message: string | null): void {
  const input = document.getElementById(FIELD_IDS[field]) as HTMLElement | null;
  if (!input) return;
  const span = ensureErrorSpan(input, field);
  if (message) {
    span.textContent = message;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', span.id);
  } else {
    span.textContent = '';
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
}

export function wireForm(form: HTMLFormElement, t: (key: string) => string): void {
  form.setAttribute('novalidate', '');
  const fields = ['name', 'contact', 'message'];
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
        setError(f, t(result.messageKey));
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
      else setError('consent', t(result.messageKey));
    };
    consent.addEventListener('change', handler);
  }

  const successEl = document.getElementById('contact-success') as HTMLElement | null;
  const errorEl = document.getElementById('contact-error') as HTMLElement | null;
  const retryBtn = errorEl?.querySelector('button') as HTMLButtonElement | null;
  const submitBtn = form.querySelector('button[type="submit"]') as HTMLButtonElement | null;

  let sending = false;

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
      setError(result.field, t(result.messageKey));
      const input = document.getElementById(FIELD_IDS[result.field]);
      if (input) (input as HTMLElement).focus();
      return;
    }
    if (!isOnline()) {
      showError('network');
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
      if (msg) msg.textContent = t(code === 'network' ? 'form.error.network' : 'form.error.provider');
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
}
