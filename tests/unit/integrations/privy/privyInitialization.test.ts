import { resolvePrivyInitializationError } from '@/integrations/privy/privyInitialization';

describe('Privy initialization', () => {
  const initialError = new Error('The first startup request failed.');

  it('clears the first error when the SDK has recovered and can present sign-in', () => {
    expect(resolvePrivyInitializationError(initialError, true, true)).toBeNull();
  });

  it('preserves a real failure even if the SDK readiness flag has settled', () => {
    expect(resolvePrivyInitializationError(initialError, true, false)).toBe(initialError);
  });

  it('waits for full SDK readiness even after loading the app configuration', () => {
    expect(resolvePrivyInitializationError(initialError, false, true)).toBe(initialError);
    expect(resolvePrivyInitializationError(null, false, false)).toBeNull();
  });
});
