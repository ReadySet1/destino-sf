/**
 * Store orders are created by the checkout actions. The checkout API has routes only below its
 * root (such as payment), never at the root itself.
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../../../..');

// Built at runtime so this file's own text never contains the path it searches for
const ROUTE = ['', 'api', 'checkout'].join('/');

// The exact path, not a sub-path such as the payment route
const EXACT_ROUTE = new RegExp(`${ROUTE}(?![/\\w-])`);

const appFiles = () =>
  readdirSync(path.join(ROOT, 'src'), { recursive: true })
    .map(file => path.join('src', String(file)))
    .filter(file => /\.(ts|tsx|js|jsx)$/.test(file))
    .filter(file => !file.startsWith(path.join('src', '__tests__') + path.sep));

describe('checkout root route', () => {
  it('does not exist', () => {
    expect(existsSync(path.join(ROOT, 'src/app', ROUTE, 'route.ts'))).toBe(false);
  });

  it('is not registered in the API docs', () => {
    const source = readFileSync(path.join(ROOT, 'src/lib/api/register-schemas.ts'), 'utf8');
    const registered = new RegExp(`path:\\s*['"\`]${ROUTE}['"\`]`);

    expect(source).not.toMatch(registered);
  });

  it('is not requested from app code', () => {
    const files = appFiles();
    expect(files.length).toBeGreaterThan(100);

    // Prefix checks such as rate limiting cover every checkout route and stay
    const requests = files.flatMap(file =>
      readFileSync(path.join(ROOT, file), 'utf8')
        .split('\n')
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(({ line }) => EXACT_ROUTE.test(line) && !line.includes('startsWith('))
        .map(({ at }) => at)
    );

    expect(requests).toEqual([]);
  });
});
