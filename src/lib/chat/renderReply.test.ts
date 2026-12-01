import { describe, it, expect } from 'vitest';
import { renderReply } from './renderReply';

describe('renderReply', () => {
  it('renders markdown', () => {
    expect(renderReply('**60×8**\n- a')).toContain('<strong>60×8</strong>');
    expect(renderReply('- a')).toContain('<li>a</li>');
  });

  it.each([
    '<script>alert(1)</script>',
    'hi <img src=x onerror=alert(1)>',
    '![x](https://evil.test/leak.png)',
    '[x](javascript:alert(1))',
    '[x](data:text/html,hi)',
    '[x](https://a.test/"onmouseover="alert(1))',
  ])('leaves nothing active in %s', (input) => {
    const el = document.createElement('div');
    el.innerHTML = renderReply(input);
    expect(el.querySelector('script, img')).toBeNull();
    for (const a of el.querySelectorAll('a')) {
      expect(a.getAttribute('href')).toMatch(/^https:\/\//);
      expect(a.getAttributeNames().sort()).toEqual(['href', 'rel', 'target']);
    }
  });

  it('keeps safe links', () => {
    expect(renderReply('[x](https://a.test)')).toContain('href="https://a.test"');
  });
});
