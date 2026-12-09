export function isJupiterNoRoute(payload: unknown): boolean {
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload) as unknown;
    } catch {
      return false;
    }
  }
  if (payload === null || typeof payload !== 'object') return false;
  const { error, errorCode, code } = payload as Record<string, unknown>;
  const routeCode = typeof errorCode === 'string' ? errorCode : code;
  return error === 'No routes found' || routeCode === 'COULD_NOT_FIND_ANY_ROUTE' ||
    routeCode === 'ROUTE_PLAN_DOES_NOT_CONSUME_ALL_THE_AMOUNT' || routeCode === 'NO_ROUTES_FOUND';
}
