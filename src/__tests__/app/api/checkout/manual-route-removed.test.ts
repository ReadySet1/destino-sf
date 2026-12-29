/**
 * Cash orders get their payment method when checkout creates them. No route changes the payment
 * method of an existing order.
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '../../../../..');

// Built at runtime so this file's own text never contains the path it searches for
const ROUTE = ['', 'api', 'checkout', 'manual'].join('/');

const filesUnder = (dir: string) =>
  readdirSync(path.join(ROOT, dir), { recursive: true })
    .map(file => path.join(ROOT, dir, String(file)))
    .filter(file => /\.(ts|tsx|js|jsx|json|md)$/.test(file))
    .filter(file => path.resolve(file) !== __filename);

describe('manual checkout route', () => {
  it('does not exist', () => {
    expect(existsSync(path.join(ROOT, 'src/app', ROUTE, 'route.ts'))).toBe(false);
  });

  it('is not called from src or tests', () => {
    const files = [...filesUnder('src'), ...filesUnder('tests')];
    expect(files.length).toBeGreaterThan(100);

    const callers = files
      .filter(file => readFileSync(file, 'utf8').includes(ROUTE))
      .map(file => path.relative(ROOT, file));

    expect(callers).toEqual([]);
  });
});
