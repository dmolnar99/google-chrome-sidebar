import { describe, expect, it } from 'vitest';
import { tabLabel } from './tabLabel';

describe('tabLabel', () => {
  it('prefers the title, then the address', () => {
    expect(tabLabel({ title: 'A', url: 'https://a.test/', pendingUrl: 'https://b.test/' })).toBe('A');
    expect(tabLabel({ title: '', url: 'https://a.test/' })).toBe('https://a.test/');
  });

  it('names the site a new tab is heading to', () => {
    expect(tabLabel({ title: '', url: '', pendingUrl: 'https://www.a.test/some/page' })).toBe('a.test');
  });

  it('falls back to "Loading…" when there is no site name', () => {
    expect(tabLabel({ title: '', url: '' })).toBe('Loading…');
    expect(tabLabel({ pendingUrl: 'file:///tmp/a.html' })).toBe('Loading…');
    expect(tabLabel({ pendingUrl: 'not a url' })).toBe('Loading…');
  });
});
