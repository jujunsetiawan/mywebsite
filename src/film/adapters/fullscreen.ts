export function mountFullscreen(document: Document, signal: AbortSignal) {
  const html = document.documentElement;
  const controls = document.querySelectorAll<HTMLButtonElement>('[data-chrome="fullscreen"]');
  if (!document.fullscreenEnabled || typeof html.requestFullscreen !== 'function') {
    html.dataset.fit = 'screen';
    controls.forEach(button => button.remove());
    return { enter() {} };
  }

  const attempt = (action: () => Promise<void>) => {
    try { void action().catch(() => {}); }
    catch { /* Some browsers can deny synchronously. Entry is still usable. */ }
  };
  const enter = () => {
    if (!document.fullscreenElement) attempt(() => html.requestFullscreen());
  };
  const render = () => {
    const pressed = String(document.fullscreenElement === html);
    controls.forEach(button => button.setAttribute('aria-pressed', pressed));
  };
  for (const button of controls) {
    button.addEventListener('click', () => {
      if (document.fullscreenElement === html) attempt(() => document.exitFullscreen());
      else enter();
    }, { signal });
  }
  document.addEventListener('fullscreenchange', render, { signal });
  render();
  return { enter };
}
