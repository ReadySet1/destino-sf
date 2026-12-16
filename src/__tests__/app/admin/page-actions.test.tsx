/**
 * Server Actions declared inside admin pages: only an admin reaches the database.
 */
import { isValidElement, type ReactNode } from 'react';

const mockVerifyAdminAccess = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockDeleteUser = jest.fn();
const mockResend = jest.fn();

const PRODUCT_ID = '3f2b8c1e-5d4a-4b6c-8e7f-1a2b3c4d5e6f';

jest.mock('@/lib/auth/admin-guard', () => ({
  verifyAdminAccess: () => mockVerifyAdminAccess(),
}));
jest.mock('@/lib/db', () => ({
  prisma: {
    category: { findMany: async () => [], findUnique: async () => null },
    product: {
      create: (...args: unknown[]) => mockCreate(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
      findUnique: async () => ({
        id: PRODUCT_ID,
        name: 'Alfajor',
        price: 5,
        images: [],
        variants: [],
      }),
    },
  },
}));
jest.mock('@/lib/db-unified', () => ({
  prisma: { profile: { findMany: async () => [{ id: 'u2' }], count: async () => 1 } },
  withRetry: (operation: () => unknown) => operation(),
}));
jest.mock('@/lib/square/write-queue', () => ({
  isWritebackEnabled: () => false,
  enqueueSquareWrite: jest.fn(),
}));
jest.mock('@/app/(dashboard)/admin/users/actions', () => ({
  deleteUserAction: (...args: unknown[]) => mockDeleteUser(...args),
  resendPasswordSetupAction: (...args: unknown[]) => mockResend(...args),
}));
jest.mock('@/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

import NewProductPage from '@/app/(dashboard)/admin/products/new/page';
import EditProductPage from '@/app/(dashboard)/admin/products/[id]/page';
import UsersPage from '@/app/(dashboard)/admin/users/page';

type Action = (formData: FormData) => Promise<void>;

/** Finds the function passed as the given prop anywhere in the rendered tree. */
const findAction = (node: ReactNode, prop: string): Action | undefined => {
  if (Array.isArray(node)) {
    return node.map(child => findAction(child, prop)).find(Boolean);
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  const value = node.props[prop];
  return typeof value === 'function'
    ? (value as Action)
    : findAction(node.props.children as ReactNode, prop);
};

const productForm = () => {
  const data = new FormData();
  Object.entries({ productId: PRODUCT_ID, name: 'Alfajor', price: '5', categoryId: 'c1' }).forEach(
    ([key, value]) => data.append(key, value)
  );
  return data;
};
const userForm = () => {
  const data = new FormData();
  data.append('id', 'u2');
  return data;
};

const usersPage = () =>
  UsersPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) });

const cases: [
  string,
  () => Promise<ReactNode>,
  string,
  () => FormData,
  jest.Mock,
  string | undefined,
][] = [
  ['create product', () => NewProductPage(), 'action', productForm, mockCreate, '/admin/products'],
  [
    'update product',
    () =>
      EditProductPage({
        params: Promise.resolve({ id: PRODUCT_ID }),
        searchParams: Promise.resolve({}),
      }),
    'action',
    productForm,
    mockUpdate,
    '/admin/products',
  ],
  ['delete user', usersPage, 'onDelete', userForm, mockDeleteUser, undefined],
  ['send password setup', usersPage, 'onSendInvite', userForm, mockResend, undefined],
];

describe('admin page actions', () => {
  beforeEach(() => {
    [mockCreate, mockUpdate, mockDeleteUser, mockResend].forEach(mock => {
      mock.mockReset();
      mock.mockResolvedValue({ success: true });
    });
  });

  it.each(cases)('%s does nothing without an admin', async (_name, page, prop, form, work) => {
    mockVerifyAdminAccess.mockResolvedValue({ authorized: false, error: 'Admin access required' });
    const action = findAction(await page(), prop);
    expect(action).toBeDefined();

    await action!(form()).catch((error: Error) =>
      expect(error.message).toBe('Admin access required')
    );

    expect(work).not.toHaveBeenCalled();
  });

  it.each(cases)('%s works for an admin', async (_name, page, prop, form, work, target) => {
    mockVerifyAdminAccess.mockResolvedValue({ authorized: true });
    const action = findAction(await page(), prop);

    const outcome = await action!(form()).catch((error: Error) => error.message);

    expect(work).toHaveBeenCalledTimes(1);
    expect(outcome).toBe(target && `NEXT_REDIRECT ${target}`);
  });
});
