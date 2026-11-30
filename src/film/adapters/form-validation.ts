export type FieldName = 'name' | 'contact' | 'message' | 'consent';

export type ValidationFailure = {
  ok: false;
  field: FieldName;
  code: 'validation';
  messageKey: string;
};

export type ValidationResult = { ok: true } | ValidationFailure;

export function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, '');
}

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isPhone(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return false;
  return /^[+\s\d-]+$/.test(value) && /[0-9]/.test(value);
}

export function validateField(
  name: FieldName | string,
  value: string,
  consentChecked: boolean
): ValidationResult {
  if (name === 'name') {
    const stripped = stripControlChars(value);
    const trimmed = stripped.trim();
    if (trimmed === '') {
      return { ok: false, field: 'name', code: 'validation', messageKey: 'form.error.required-name' };
    }
    if (stripped.length > 40) {
      return { ok: false, field: 'name', code: 'validation', messageKey: 'form.error.name-too-long' };
    }
    return { ok: true };
  }
  if (name === 'contact') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return { ok: false, field: 'contact', code: 'validation', messageKey: 'form.error.required-contact' };
    }
    if (!isEmail(trimmed) && !isPhone(trimmed)) {
      return { ok: false, field: 'contact', code: 'validation', messageKey: 'form.error.contact-format' };
    }
    return { ok: true };
  }
  if (name === 'message') {
    if (value.trim() === '') {
      return { ok: false, field: 'message', code: 'validation', messageKey: 'form.error.required-message' };
    }
    return { ok: true };
  }
  if (name === 'consent') {
    if (!consentChecked) {
      return { ok: false, field: 'consent', code: 'validation', messageKey: 'form.error.required-consent' };
    }
    return { ok: true };
  }
  return { ok: true };
}

export function validateForm(values: {
  name: string;
  contact: string;
  message: string;
  consentChecked: boolean;
  company?: string;
}): ValidationResult {
  const order: (FieldName)[] = ['name', 'contact', 'message', 'consent'];
  for (const f of order) {
    const r =
      f === 'consent'
        ? validateField(f, '', values.consentChecked)
        : validateField(f, (values as any)[f], values.consentChecked);
    if (!r.ok) return r;
  }
  return { ok: true };
}
