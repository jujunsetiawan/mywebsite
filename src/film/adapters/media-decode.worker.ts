self.onmessage = async (event: MessageEvent<{ id: number; bytes: ArrayBuffer }>) => {
  const { id, bytes } = event.data;
  if (typeof createImageBitmap !== 'function') { self.postMessage({ id, fatal: true }); return; }
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/avif' }));
    self.postMessage({ id, bitmap }, { transfer: [bitmap] });
  } catch { self.postMessage({ id }); }
};
