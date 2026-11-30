// Pure link builders for the contact facts (Story 2.1), testable without `astro:content`.

/** `https://wa.me/<digits>` for a display number such as `+62 856-9507-8232`. */
export function whatsappUrl(display: string): string {
  return `https://wa.me/${display.replace(/\D/g, '')}`;
}

/** `mailto:<address>` for a validated email address. */
export function mailtoUrl(email: string): string {
  return `mailto:${email}`;
}
