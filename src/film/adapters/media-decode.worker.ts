self.onmessage = async (event: MessageEvent<{ id: number; bytes: ArrayBuffer; type?: 'image/avif' | 'image/png' }>) => {
  const { id, bytes, type = 'image/avif' } = event.data;
  if (typeof createImageBitmap !== 'function') { self.postMessage({ id, fatal: true }); return; }
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type }));
    self.postMessage({ id, bitmap }, { transfer: [bitmap] });
  } catch { self.postMessage({ id }); }
};
