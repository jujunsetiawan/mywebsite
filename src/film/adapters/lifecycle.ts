/** Reports whether the document and stage both permit drawing. */
export function mountFilmLifecycle(document: Document, stage: HTMLElement, onActive: (active: boolean) => void) {
  let intersecting = false;
  const update = () => onActive(!document.hidden && intersecting);
  document.addEventListener('visibilitychange', update);
  const Observer = document.defaultView?.IntersectionObserver;
  const observer = Observer ? new Observer(entries => {
    intersecting = entries.some(entry => entry.isIntersecting);
    update();
  }) : null;
  if (observer) observer.observe(stage);
  else intersecting = true;
  update();
  return { destroy() { observer?.disconnect(); document.removeEventListener('visibilitychange', update); } };
}
