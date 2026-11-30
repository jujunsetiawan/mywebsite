import { wireForm } from './adapters/form.ts';

document.addEventListener('DOMContentLoaded', () => {
  const form = document.querySelector('#contact-form') as HTMLFormElement | null;
  if (!form) return;
  wireForm(form, (key) => key);
});
