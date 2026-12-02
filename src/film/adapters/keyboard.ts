export function mountKeyboard(document: Document, stage: HTMLElement, seek: (destination: 'first' | 'offer') => void) {
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!stage.hasAttribute('data-activated') || (event.target !== document.body && event.target !== stage)) return;
    if (event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    seek(event.key === 'Home' ? 'first' : 'offer');
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}
