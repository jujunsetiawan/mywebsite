// Story 2.1: the static contact section on both language homes. Works with JS
// disabled (native `required`), no client JS, no hub links yet.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { test } from './windowed-film-fixture.ts';

const COPY = {
  id: {
    eyebrow: 'Episode 2 · Sekuel',
    headline: /Film berikutnya butuh\s+pemeran utama\./,
    lead: 'Ceritakan sistem yang ingin kamu bangun, atau yang sedang butuh dijaga. Mari buat sekuelnya bersama.',
    form: 'Formulir · Ceritakan proyekmu →',
    whatsapp: 'WhatsApp · Ngobrol langsung',
    emailLabel: 'Email',
    name: 'Nama',
    contact: 'Email atau WhatsApp',
    company: 'Perusahaan (opsional)',
    message: 'Ceritakan kebutuhanmu',
    placeholder: 'Misalnya: sistem order kami sering lambat saat jam sibuk…',
    consent: 'Dengan mengirim, kamu setuju datamu dipakai hanya untuk membalas pesan ini.',
    privacy: 'Kebijakan privasi',
    submit: 'Kirim pesan →',
  },
  en: {
    eyebrow: 'Episode 2 · The sequel',
    headline: /The next film needs\s+a lead\./,
    lead: "Tell me about the system you want to build, or the one that needs guarding. Let's make the sequel together.",
    form: 'Form · Tell me about your project →',
    whatsapp: 'WhatsApp · Chat directly',
    emailLabel: 'Email',
    name: 'Name',
    contact: 'Email or WhatsApp',
    company: 'Company (optional)',
    message: 'What do you need?',
    placeholder: 'For example: our order system slows down at peak hours…',
    consent: 'By sending this, you agree your details are used only to reply to you.',
    privacy: 'Privacy policy',
    submit: 'Send message →',
  },
} as const;

const devConfig = JSON.parse(readFileSync(path.join(process.cwd(), 'config/site.development.json'), 'utf8'));
const ENDPOINT = devConfig.contact.endpoint as string;
const ACCESS_KEY = devConfig.contact.accessKey as string;

test.describe('static contact section with JS disabled', () => {
  test.use({ javaScriptEnabled: false });

  for (const lang of ['id', 'en'] as const) {
    test(`/${lang}/ renders one #hubungi with the full static content`, async ({ page }) => {
      const response = await page.goto(`/${lang}/`);
      expect(response?.status()).toBe(200);
      expect(response?.headers()['content-security-policy']).toContain(
        "form-action 'self' https://api.web3forms.com",
      );

      const section = page.locator('#hubungi');
      await expect(section).toHaveCount(1);
      await expect(section).toBeVisible();
      const copy = COPY[lang];

      await expect(section.locator('.contact-eyebrow')).toHaveText(copy.eyebrow);
      await expect(section.locator('h2')).toHaveText(copy.headline);
      await expect(section.locator('h2 em')).toHaveCSS('color', 'rgb(243, 217, 184)');
      await expect(section.locator('.contact-lead')).toHaveText(copy.lead);

      const whatsapp = section.getByRole('link', { name: /WhatsApp/ });
      await expect(whatsapp).toHaveAttribute('href', 'https://wa.me/6285695078232');
      await expect(whatsapp).toHaveAccessibleName(/WhatsApp.*\+62 856-9507-8232/);
      await expect(whatsapp).toContainText(copy.whatsapp);

      const email = section.getByRole('link', { name: /jujunsetiawan10@gmail\.com/ });
      await expect(email).toHaveAttribute('href', 'mailto:jujunsetiawan10@gmail.com');
      await expect(email).toContainText(copy.emailLabel);
      const emailValue = email.locator('em');
      await expect(emailValue).toHaveText('jujunsetiawan10@gmail.com');
      await expect(emailValue).toHaveCSS('font-style', 'italic');
      await expect(emailValue).toHaveCSS('color', 'rgb(243, 217, 184)');

      const form = section.locator('form');
      await expect(form).toHaveAttribute('action', ENDPOINT);
      await expect(form).toHaveAttribute('method', 'post');
      await expect(form.locator('input[name="access_key"]')).toHaveValue(ACCESS_KEY);
      await expect(section.getByRole('heading', { level: 3 }).first()).toHaveText(copy.form);

      const textFields = [
        { id: 'contact-name', name: 'name', label: copy.name, required: true, autocomplete: 'name' },
        { id: 'contact-contact', name: 'contact', label: copy.contact, required: true, autocomplete: 'email' },
        { id: 'contact-company', name: 'company', label: copy.company, required: false, autocomplete: 'organization' },
        { id: 'contact-message', name: 'message', label: copy.message, required: true, autocomplete: undefined },
      ] as const;
      for (const field of textFields) {
        const control = form.locator(`#${field.id}`);
        await expect(control).toHaveAttribute('name', field.name);
        await expect(control).toHaveAccessibleName(field.label);
        if (field.required) await expect(control).toHaveAttribute('required', '');
        else expect(await control.evaluate((el) => el.hasAttribute('required'))).toBe(false);
        if (field.autocomplete) await expect(control).toHaveAttribute('autocomplete', field.autocomplete);
      }
      await expect(form.locator('#contact-name')).toHaveAttribute('maxlength', '40');
      const message = form.locator('#contact-message');
      await expect(message).toHaveJSProperty('tagName', 'TEXTAREA');
      await expect(message).toHaveAttribute('placeholder', copy.placeholder);

      const consent = form.locator('#contact-consent');
      await expect(consent).toHaveAttribute('type', 'checkbox');
      await expect(consent).toHaveAttribute('required', '');
      await expect(form.locator('label[for="contact-consent"]')).toContainText(copy.consent);
      await expect(form.locator('button[type="submit"]')).toHaveText(copy.submit);

      const privacy = section.getByRole('link', { name: copy.privacy });
      await expect(privacy).toHaveAttribute('href', `/${lang}/privasi/`);
      await expect(privacy).toHaveText(copy.privacy);
      expect((await page.request.get(`/${lang}/privasi/`)).status()).toBe(200);

      // Native `required` blocks an empty send: the page stays put.
      await form.locator('button[type="submit"]').click();
      await expect(page).toHaveURL(new RegExp(`/${lang}/$`));
    });
  }
});

for (const lang of ['id', 'en'] as const) {
  test(`/${lang}/ keeps hCaptcha off until the form is reached`, async ({ page }) => {
    const captchaRequests: string[] = [];
    page.on('request', (request) => {
      if (/hcaptcha\.com/.test(request.url())) captchaRequests.push(request.url());
    });

    await page.goto(`/${lang}/`);
    await page.waitForLoadState('networkidle');
    expect(captchaRequests, 'no hCaptcha request before the form is reached').toEqual([]);

    await page.locator('#hubungi').scrollIntoViewIfNeeded();
    await expect.poll(() => captchaRequests.some((url) => url.includes('js.hcaptcha.com')), {
      message: 'hCaptcha loads once the contact form is reached',
      timeout: 20_000,
    }).toBe(true);
  });
}

test('film Hubungi reaches the offer at 320/390/844/1440 px without overflow', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'the size sweep runs once');

  for (const viewport of [
    { width: 320, height: 640 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/id/');
    await page.locator('[data-entry-start]').click();

    const trigger = page.locator('[data-hold-trigger="menu"]');
    const collapsed = await trigger.isVisible();
    if (collapsed) await trigger.click();
    const chrome = page.locator(collapsed ? '[data-hold-panel="menu"]' : '.film-bar--top');
    await expect(chrome.locator('[data-chrome="skip-story"]')).toBeAttached();
    await expect(chrome.locator('[data-chrome="awards"]')).toHaveAttribute('aria-disabled', 'true');

    const contact = chrome.locator('[data-chrome="contact"]');
    await expect(contact, `${viewport.width}px`).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${viewport.width}px horizontal overflow`).toBeLessThanOrEqual(0);

    await contact.click();
    await expect(page.locator('[data-film-stage]')).toHaveAttribute('data-film-progress', '0.875');
    await expect(page.locator('[data-offer-heading]')).toBeFocused();
    await expect(page.locator('#hubungi')).toBeInViewport();
  }
});
