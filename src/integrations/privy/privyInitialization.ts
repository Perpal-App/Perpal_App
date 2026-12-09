export function resolvePrivyInitializationError(
  error: Error | null,
  isReady: boolean,
  hasAppConfig: boolean,
): Error | null {
  // The Expo provider can retain its first initialize() error after the SDK
  // loads app config during session recovery. Readiness can also settle on failure.
  return isReady && hasAppConfig ? null : error;
}
