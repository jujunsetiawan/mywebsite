/** The development HUD's unique rendered label must not ship in JS bundles. */
export function hudBundles(files: readonly { path: string; content: string }[]): string[] {
  return files.filter(file => file.path.endsWith('.js') && file.content.includes('fps median ')).map(file => file.path);
}
