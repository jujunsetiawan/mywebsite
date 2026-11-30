import { validateField, validateForm } from './form-validation.ts';

const FIELD_IDS: Record<string, string> = {
  name: 'contact-name',
  contact: 'contact-contact',
  message: 'contact-message',
  consent: 'contact-consent',
};

function errorSpanId(field: string): string {
  return `${field}-error`;
}

function getForm(): HTMLFormElement | null {
  return document.querySelector('#contact-form') as HTMLFormElement | null;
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

function setError(field: string, messageKey: string | null): void {
  const input = document.getElementById(FIELD_IDS[field]) as HTMLElement | null;
  if (!input) return;
  const span = ensureErrorSpan(input, field);
  if (messageKey) {
    // resolve copy via data attribute fallback: store key; actual text set by caller? We'll set textContent to key for now? 
    // Better: caller provides resolved text. But adapter has no i18n. Use messageKey as text fallback.
    span.textContent = messageKey;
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
      const result = validateField(f, (input as any).value, (document.getElementById(FIELD_IDS.consent) as HTMLInputElement).checked);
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

  form.addEventListener('submit', (e) => {
    const values = {
      name: (document.getElementById(FIELD_IDS.name) as HTMLInputElement).value,
      contact: (document.getElementById(FIELD_IDS.contact) as HTMLInputElement).value,
      message: (document.getElementById(FIELD_IDS.message) as HTMLTextAreaElement).value,
      consentChecked: (document.getElementById(FIELD_IDS.consent) as HTMLInputElement).checked,
    };
    const result = validateForm(values);
    // clear all errors first
    for (const f of ['name', 'contact', 'message', 'consent']) setError(f, null);
    if (!result.ok) {
      e.preventDefault();
      setError(result.field, t(result.messageKey));
      const input = document.getElementById(FIELD_IDS[result.field]);
      if (input) input.focus();
    }
  });
}
