import { describe, expect, it } from 'vitest';
import { createLanguageSwitch } from '../../src/film/adapters/language-switch.ts';

describe('film language requests', () => {
  it('caches the initial and successfully fetched language', async () => {
    const applied: string[] = [];
    const requests: string[] = [];
    const switcher = createLanguageSwitch('id', { title: 'Halo' }, async lang => {
      requests.push(lang);
      return { title: 'Hello' };
    }, copy => applied.push(copy.title!));
    await switcher('en');
    await switcher('id');
    await switcher('en');
    expect(requests).toEqual(['en']);
    expect(applied).toEqual(['Hello', 'Halo', 'Hello']);
  });

  it('rejects malformed copy and allows a retry', async () => {
    let calls = 0;
    const applied: string[] = [];
    const switcher = createLanguageSwitch('id', { title: 'Halo' }, async () => {
      calls++;
      return calls === 1 ? { wrong: 'bad' } : { title: 'Hello' };
    }, copy => applied.push(copy.title!));
    await switcher('en');
    expect(applied).toEqual([]);
    await switcher('en');
    expect(applied).toEqual(['Hello']);
  });

  it('discards an out-of-order response after the visitor changes their mind', async () => {
    let finish!: (copy: unknown) => void;
    const applied: string[] = [];
    const switcher = createLanguageSwitch('id', { title: 'Halo' }, () => new Promise(resolve => { finish = resolve; }), copy => applied.push(copy.title!));
    const pending = switcher('en');
    await switcher('id');
    finish({ title: 'Hello' });
    await pending;
    expect(applied).toEqual(['Halo']);
  });

  it('rejects a resource containing an empty translated value', async () => {
    const applied: string[] = [];
    const switcher = createLanguageSwitch('id', { title: 'Halo' }, async () => ({ title: '  ' }), copy => applied.push(copy.title!));
    await switcher('en');
    expect(applied).toEqual([]);
  });
});
