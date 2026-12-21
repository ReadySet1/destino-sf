/**
 * Admin-only API routes outside /api/admin.
 *
 * The middleware does not reject API requests, so every handler must check for an admin
 * itself. The list is read from disk: a new route in these folders fails until it does.
 */

import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';

const mockRequireAdminAccess = jest.fn();

jest.mock('@/lib/auth/admin-guard', () => ({
  requireAdminAccess: () => mockRequireAdminAccess(),
  verifyAdminAccess: async () => {
    await mockRequireAdminAccess();
    return { authorized: false, error: 'Authentication required', statusCode: 401 };
  },
}));

// ESM-only packages this Jest setup cannot load
jest.mock('uuid', () => ({ v4: jest.fn() }));
jest.mock('p-limit', () => jest.fn());

const API_DIR = path.join(process.cwd(), 'src/app/api');
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

const routesIn = (folder: string) =>
  readdirSync(path.join(API_DIR, folder), { recursive: true })
    .map(String)
    .filter(file => path.basename(file) === 'route.ts')
    .map(file => path.join(folder, file));

const routeFiles = [
  ...routesIn('square'),
  ...routesIn('alerts'),
  ...routesIn('admin/jobs'),
  ...routesIn('admin/monitoring'),
  'admin/shipping/verify/route.ts',
  'products/update-images/route.ts',
].sort();

// The contact form posts here without a session. Everything else needs an admin.
const PUBLIC_HANDLERS = ['POST alerts/customer/route.ts'];

type Handler = (request: NextRequest, context: unknown) => Promise<Response>;

const handlerNames = (file: string) => {
  const source = readFileSync(path.join(API_DIR, file), 'utf8');
  return METHODS.filter(method =>
    new RegExp(`export (async function|const) ${method}\\b`).test(source)
  );
};
const cases = routeFiles
  .flatMap(file => handlerNames(file).map(method => [method, file] as [string, string]))
  .filter(([method, file]) => !PUBLIC_HANDLERS.includes(`${method} ${file}`));

describe('admin-only API routes', () => {
  beforeEach(() => {
    mockRequireAdminAccess.mockReset();
    mockRequireAdminAccess.mockImplementation(async () => ({
      authorized: false,
      response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    }));
  });

  it('finds a handler in every route file', () => {
    expect(routeFiles.length).toBeGreaterThan(30);
    expect(routeFiles.filter(file => handlerNames(file).length === 0)).toEqual([]);
  });

  it.each(cases)('%s %s rejects a request without an admin', async (method, file) => {
    const route = (await import(path.join(API_DIR, file))) as Record<string, Handler>;
    const request = new NextRequest('http://localhost:3000/api/test', {
      method,
      ...(!['GET', 'HEAD'].includes(method) && { body: '{}' }),
    });

    const response = await route[method](request, { params: Promise.resolve({}) });

    expect(response.status).toBe(401);
    expect(mockRequireAdminAccess).toHaveBeenCalledTimes(1);
  });
});
