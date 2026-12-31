import { describe, expect, it } from 'vitest';
import { parseRoute, routePath, type Route } from './route';

describe('routes', () => {
  const routes: [string, Route][] = [
    ['/', { name: 'practice' }],
    ['/read', { name: 'read' }],
    ['/read/p1-0001', { name: 'read', passage: 'p1-0001' }],
    ['/listen', { name: 'listen' }],
    ['/listen/l1-0001', { name: 'listen', exercise: 'l1-0001' }],
    ['/translate', { name: 'translate' }],
    ['/translate/t1-0001', { name: 'translate', exercise: 't1-0001' }],
    ['/components', { name: 'components' }],
    ['/components/%E6%97%A5', { name: 'components', component: '日' }],
    ['/converse', { name: 'converse' }],
    ['/converse/65a1b2c3', { name: 'converse', conversation: '65a1b2c3' }],
    ['/grammar', { name: 'grammar' }],
    ['/grammar/p1-0001', { name: 'grammar', passage: 'p1-0001' }],
    ['/grammar/g1-005', { name: 'grammar', point: 'g1-005' }],
    ['/progress', { name: 'progress' }],
    ['/settings', { name: 'settings' }],
    ['/study/regular', { name: 'study', mode: 'regular' }],
    [
      '/study/regular/reading',
      { name: 'study', mode: 'regular', lead: 'reading' },
    ],
    ['/study/review', { name: 'study', mode: 'review' }],
    ['/study/new', { name: 'study', mode: 'new' }],
    ['/study/flagged', { name: 'study', mode: 'flagged' }],
  ];

  it.each(routes)('%s goes both ways', (path, route) => {
    expect(parseRoute(path)).toEqual(route);
    expect(routePath(route)).toBe(path);
  });

  it('ignores a trailing slash', () => {
    expect(parseRoute('/read/')).toEqual({ name: 'read' });
  });

  it('escapes IDs', () => {
    const route: Route = { name: 'read', passage: 'a/b c' };
    expect(routePath(route)).toBe('/read/a%2Fb%20c');
    expect(parseRoute(routePath(route))).toEqual(route);
  });

  it.each([
    '/nowhere',
    '/read/a/b',
    '/progress/1',
    '/study',
    '/study/everything',
    '/study/review/cooking',
    '/read/p1-0001/extra',
    '/read/%E0%A4%A',
  ])('shows Practice for %s', (path) => {
    expect(parseRoute(path)).toEqual({ name: 'practice' });
  });
});
