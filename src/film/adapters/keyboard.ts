const PAGE_KEYS = [' ', 'PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp'];
const RESERVED_KEYS = ['j', 'J', 'z', 'Z', 'x', 'X'];

export function mountKeyboard(
  document: Document,
  stage: HTMLElement,
  seek: (destination: 'first' | 'offer') => void,
  isHeld: () => boolean = () => false,
) {
  const isBodyOrStage = (target: EventTarget | null) => target === document.body || target === stage;
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!stage.hasAttribute('data-activated') || !isBodyOrStage(event.target)) return;
    if (RESERVED_KEYS.includes(event.key)) {
      event.preventDefault();
      return;
    }
    if (isHeld()) {
      if (PAGE_KEYS.includes(event.key)) event.preventDefault();
      return;
    }
    if (event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    seek(event.key === 'Home' ? 'first' : 'offer');
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}
