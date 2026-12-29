/**
 * Admin-only Server Actions.
 *
 * Every admin action checks for an admin itself. The list is read from disk: a new action
 * fails here until it starts with `verifyAdminAccess()` or is added to PUBLIC_ACTIONS on
 * purpose.
 */

import { readdirSync, readFileSync } from 'fs';
import path from 'path';

type Session = { id: string; email: string; role: 'ADMIN' | 'CUSTOMER' } | null;

let mockSession: Session = null;
let mockEffects: string[] = [];
let mockResults: Record<string, unknown> = {};

const mockGetUser = jest.fn();

// Records every call except the role lookup, which the check itself needs
const mockRecorder = (name: string) =>
  new Proxy(
    {},
    {
      get: (_target, operation) => async () => {
        const call = `${name}.${String(operation)}`;
        if (name === 'profile' && ['upsert', 'findUnique'].includes(String(operation))) {
          return mockSession;
        }
        mockEffects.push(call);
        return mockResults[call] ?? {};
      },
    }
  );
const mockPrisma = new Proxy(
  {},
  { get: (_target, model) => (model === 'then' ? undefined : mockRecorder(String(model))) }
);

// The shared mock has no enums, and the check compares against UserRole
jest.mock('@prisma/client', () => jest.requireActual('@prisma/client'));

jest.mock('@/utils/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: () => mockGetUser() } }),
}));
jest.mock('@/lib/db', () => ({ prisma: mockPrisma, db: mockPrisma }));
jest.mock('@/lib/db-unified', () => ({
  prisma: mockPrisma,
  withRetry: (operation: () => unknown) => operation(),
}));
jest.mock('@/lib/db-utils', () => ({
  withDatabaseConnection: (operation: () => unknown) => operation(),
}));
jest.mock('@/lib/square/sync', () => ({
  syncSquareProducts: async () => {
    mockEffects.push('square.sync');
    return { success: true, message: 'Synced', syncedProducts: 3 };
  },
}));
jest.mock('@/lib/square/write-queue', () => ({
  isWritebackEnabled: () => false,
  enqueueSquareWrite: async () => mockEffects.push('square.enqueue'),
}));
jest.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        inviteUserByEmail: async () => {
          mockEffects.push('auth.invite');
          return { data: { user: { id: 'new-user', email: 'new@example.com' } }, error: null };
        },
        deleteUser: async () => {
          mockEffects.push('auth.delete');
          return { error: null };
        },
      },
    },
  },
}));
jest.mock('@/lib/concurrency/label-lease', () => ({
  acquireLabelLease: async () => {
    mockEffects.push('label.acquire');
    return { acquired: false, reason: 'already_has_label' };
  },
  releaseLabelLease: async () => mockEffects.push('label.release'),
  forceReleaseLabelLease: async () => mockEffects.push('label.forceRelease'),
}));
jest.mock('@/lib/alerts', () => ({
  AlertService: class {
    sendPaymentFailedAlert = async () => {};
    sendOrderStatusChangeAlert = async () => {};
  },
}));
jest.mock('@/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

// ESM-only packages this Jest setup cannot load
jest.mock('uuid', () => ({ v4: jest.fn() }));
jest.mock('p-limit', () => jest.fn());

const SRC_DIR = path.join(process.cwd(), 'src');

// Used by the store, checkout, sign-in or server code. None of these may require an admin.
const PUBLIC_ACTIONS: Record<string, string[]> = {
  'actions/catering.ts': [
    'addCateringPackageRating',
    'createCateringOrderAndProcessPayment',
    'getBoxedLunchData',
    'getBoxedLunchEntrees',
    'getBoxedLunchTiers',
    'getBoxedLunchTiersWithEntrees',
    'getCateringItems',
    'getCateringPackageById',
    'getCateringPackages',
    'saveCateringContactInfo',
    'submitCateringInquiry',
    'validateCateringOrderWithDeliveryZone',
  ],
  'actions/delivery-actions.ts': ['calculateDeliveryFeeAction'],
  'app/(store)/account/actions.ts': ['handleSignOut', 'updateProfileAction'],
  'app/actions/auth.ts': [
    'forgotPasswordAction',
    'getAuthenticatedUserProfile',
    'magicLinkSignInAction',
    'resetPasswordAction',
    'setupPasswordAction',
    'signInAction',
    'signOutAction',
    'signUpAction',
  ],
  'app/actions/duplicate-prevention.ts': ['checkForDuplicateOrders'],
  'app/actions/orders.ts': [
    'createManualPaymentOrder',
    'createOrder',
    'createOrderAndGenerateCheckoutUrl',
    'validateOrderMinimumsServer',
  ],
  'app/actions/shipping.ts': ['getShippingRates', 'trackShipment'],
  'app/prisma-demo/actions.ts': ['testPrismaServerAction'],
  'utils/server/serialize-server-data.ts': ['preparePrismaData', 'serializeServerData'],
};

// Reads whose callers expect plain data, so there is no field to carry a message
const WITHOUT_MESSAGE = ['getCategories', 'getEnhancedCateringItem'];

const sources = readdirSync(SRC_DIR, { recursive: true })
  .map(String)
  .filter(file => /\.(ts|tsx)$/.test(file) && !file.includes('__tests__'))
  .map(file => ({ file, source: readFileSync(path.join(SRC_DIR, file), 'utf8') }))
  .filter(({ source }) => /['"]use server['"]/.test(source));

const isActionModule = (source: string) =>
  /^(?:\s|\/\/.*\n|\/\*[\s\S]*?\*\/)*['"]use server['"]/.test(source);

const actions = sources
  .filter(({ source }) => isActionModule(source))
  .flatMap(({ file, source }) =>
    [...source.matchAll(/^export (?:async function|const) (\w+)/gm)].map(
      match => [match[1], file] as [string, string]
    )
  );
const isPublic = (name: string, file: string) => PUBLIC_ACTIONS[file]?.includes(name) ?? false;
const adminActions = actions.filter(([name, file]) => !isPublic(name, file));

const inlineActions = sources
  .filter(({ source }) => !isActionModule(source))
  .flatMap(({ file, source }) =>
    source
      .split(/['"]use server['"];?/)
      .slice(1)
      .map((body, index) => [file, index + 1, body.trimStart()] as [string, number, string])
  );

const load = async (file: string) =>
  (await import(path.join(SRC_DIR, file))) as Record<
    string,
    (...args: unknown[]) => Promise<unknown>
  >;

const signIn = (role: 'ADMIN' | 'CUSTOMER' | null) => {
  mockSession = role && { id: 'user-1', email: 'user@example.com', role };
  mockGetUser.mockReset();
  mockGetUser.mockImplementation(async () => ({ data: { user: mockSession }, error: null }));
};

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  Object.entries(fields).forEach(([key, value]) => data.append(key, value));
  return data;
};

beforeEach(() => {
  mockEffects = [];
  mockResults = {};
  signIn(null);
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

describe('admin-only Server Actions', () => {
  it('finds the actions on disk and has no outdated public entries', () => {
    expect(adminActions.length).toBeGreaterThan(35);
    expect(inlineActions.length).toBeGreaterThan(5);

    const known = actions.map(([name, file]) => `${file}#${name}`);
    const listed = Object.entries(PUBLIC_ACTIONS).flatMap(([file, names]) =>
      names.map(name => `${file}#${name}`)
    );
    expect(listed.filter(entry => !known.includes(entry))).toEqual([]);
  });

  describe.each([
    ['without a session', null, 'Authentication required'],
    ['with a customer session', 'CUSTOMER', 'Admin access required'],
  ] as const)('%s', (_label, role, message) => {
    it.each(adminActions)('%s (%s) is rejected', async (name, file) => {
      const action = (await load(file))[name];
      signIn(role);

      // No arguments: the check must come before anything reads them
      const outcome = await action().catch((error: Error) => ({ error: error.message }));

      expect(mockGetUser).toHaveBeenCalledTimes(1);
      expect(mockEffects).toEqual([]);
      if (!WITHOUT_MESSAGE.includes(name)) {
        expect(JSON.stringify(outcome)).toContain(message);
      }
    });
  });

  it.each(inlineActions)('%s inline action %i starts with the admin check', (_f, _i, body) => {
    expect(body).toMatch(/^const \w+ = await verifyAdminAccess\(\);\s+if \(!\w+\.authorized\)/);
  });
});

describe('admin Server Actions with an admin session', () => {
  const ADMIN = 'app/(dashboard)/admin';

  it.each<[string, string, unknown[], string, object | undefined]>([
    [
      `${ADMIN}/products/actions.ts`,
      'updateProductCategory',
      [form({ productId: 'p1', categoryId: 'c1' })],
      'product.update',
      { success: true },
    ],
    [
      `${ADMIN}/products/actions.ts`,
      'manualSyncFromSquare',
      [],
      'square.sync',
      { success: true, syncedProducts: 3 },
    ],
    [
      `${ADMIN}/categories/actions.ts`,
      'createCategoryAction',
      [{ success: false }, form({ name: 'Alfajores' })],
      'category.create',
      { success: true },
    ],
    [
      `${ADMIN}/orders/manual/actions.ts`,
      'updateOrderStatus',
      ['o1', 'READY'],
      'order.update',
      { success: true },
    ],
    [
      `${ADMIN}/users/actions.ts`,
      'updateUserAction',
      [form({ id: 'u2', email: 'u2@example.com', role: 'CUSTOMER' })],
      'profile.update',
      { success: true },
    ],
    [`${ADMIN}/users/actions.ts`, 'deleteUserAction', ['u2'], 'auth.delete', { success: true }],
    [`${ADMIN}/orders/actions.ts`, 'releaseLabelLock', ['o1'], 'label.forceRelease', undefined],
    [`${ADMIN}/orders/actions.ts`, 'purchaseShippingLabel', ['o1', 'r1'], 'label.acquire', {}],
    ['actions/catering.ts', 'updateCateringPackage', ['p1', {}], 'cateringPackage.update', {}],
    ['app/actions/orders.ts', 'updateOrderPayment', ['o1', 'sq1'], 'order.update', undefined],
  ])('%s %s still does its work', async (file, name, args, effect, expected) => {
    const action = (await load(file))[name];
    mockResults = { 'category.findMany': [], 'order.findUnique': { id: 'o1', retryCount: 0 } };
    signIn('ADMIN');

    const result = await action(...args);

    expect(mockEffects).toContain(effect);
    if (expected) expect(result).toMatchObject(expected);
  });
});

describe('label purchase from checkout and webhooks', () => {
  it('runs without a session and is not a Server Action itself', async () => {
    const { purchaseShippingLabel } = await load('app/actions/labels.ts');
    mockResults = { 'order.findUnique': { id: 'o1', retryCount: 0 } };

    const result = await purchaseShippingLabel('o1', 'r1');

    expect(result).toMatchObject({ success: true });
    expect(mockEffects).toContain('label.acquire');
    expect(mockGetUser).not.toHaveBeenCalled();
    expect(actions.map(([, file]) => file)).not.toContain('app/actions/labels.ts');
  });
});

describe('server-only modules', () => {
  it.each(['lib/profile-sync.ts', 'app/actions/createManualOrder.ts'])(
    '%s exports no Server Actions',
    file => {
      expect(actions.map(([, actionFile]) => actionFile)).not.toContain(file);
    }
  );

  it.each([
    ['getOrderById', 'app/actions/orders.ts'],
    ['saveContactInfo', 'actions/catering.ts'],
  ])('%s (%s) is not a Server Action', (name, file) => {
    expect(actions).not.toContainEqual([name, file]);
  });
});
