/** Waits for web fonts and every <img> (lazy ones are forced eager) so measurements are final. */
export async function waitForLayoutReady(doc: Document = document): Promise<void> {
  const imgs = Array.from(doc.images);
  for (const img of imgs) if (img.loading === 'lazy') img.loading = 'eager';
  await Promise.all([
    doc.fonts?.ready,
    ...imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), { once: true });
            img.addEventListener('error', () => resolve(), { once: true });
          }),
    ),
  ]);
  await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
}
