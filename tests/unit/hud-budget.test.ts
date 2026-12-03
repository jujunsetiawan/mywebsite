import { expect, it } from 'vitest';
import { hudBundles } from '../../scripts/budgets/hud.ts';

it('detects development HUD code in a production JavaScript bundle', () => {
  expect(hudBundles([{ path: 'a.js', content: 'const label="fps median ";' }, { path: 'a.css', content: 'fps median ' }])).toEqual(['a.js']);
  expect(hudBundles([{ path: 'a.js', content: 'normal production script' }])).toEqual([]);
});
