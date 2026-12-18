import React from 'react';
import { render } from '@testing-library/react';
import Seo from './Seo';

jest.mock('src/lab/appPath', () => ({ appPath: (path: string) => '/combat' + path }));

it('keeps one canonical and matching og:url through Companion view changes', () => {
  document.head.innerHTML = '<link rel="canonical" href="https://ktcompanion.ru/combat">';
  const view = (path: string) => <Seo title="Calculator" description="Odds" path={path} />;
  const { rerender } = render(view('/'));
  for (const [path, expected] of [['/', '/combat'], ['/fight/', '/combat/fight/'],
    ['/?view=mass', '/combat?view=mass'], ['/', '/combat']]) {
    rerender(view(path));
    const links = document.head.querySelectorAll('link[rel="canonical"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe(window.location.origin + expected);
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(window.location.origin + expected);
  }
});
