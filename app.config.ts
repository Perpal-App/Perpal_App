import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Perpal — private, non-custodial perpetuals client.
 *
 * This app is a custom native build only. It is not supported under Expo Go:
 * Privy, secure storage, and biometrics require a
 * custom development build or a release-like build.
 *
 * Identity values (name, slug, bundle identifiers, scheme) live here because
 * they are app identity, not configuration. Every service origin, RPC endpoint,
 * relayer endpoint and provider key must come from environment configuration
 * instead — see `.env.example`.
 */
const IOS_BUNDLE_IDENTIFIER = 'com.perpal.app';
const ANDROID_PACKAGE = 'com.perpal.app';
const URL_SCHEME = 'perpal';

// Surface-level brand colors only. Semantic design tokens live in the app.
const BACKGROUND = '#0B0D10';
// Match colors.launchBackdrop so the system splash and the first React frame blend.
const LAUNCH_BACKGROUND = '#A78BFA';

/**
 * Every font the app is allowed to render, embedded natively at build time so
 * the faces are available synchronously on the first frame with no runtime
 * loading.
 *
 * Each face is registered under its own PostScript name rather than as weights
 * of a single "Poppins" family. That is what makes `fontFamily: 'Poppins-SemiBold'`
 * resolve the real SemiBold file on both platforms — iOS matches the PostScript
 * name, Android matches the family name declared below — instead of letting
 * Android synthesise a bold from Regular. Each face is declared at weight 400
 * for the same reason: styles pick a face by name and never set `fontWeight`.
 * The app-side counterpart of this list is `src/theme/fonts.ts`.
 */
const APP_FONTS = [
  { family: 'Poppins-Regular', path: './assets/fonts/poppins/Poppins-Regular.ttf' },
  { family: 'Poppins-Medium', path: './assets/fonts/poppins/Poppins-Medium.ttf' },
  { family: 'Poppins-SemiBold', path: './assets/fonts/poppins/Poppins-SemiBold.ttf' },
  { family: 'Poppins-Bold', path: './assets/fonts/poppins/Poppins-Bold.ttf' },
  // Inter for figures (SIL OFL 1.1, assets/fonts/inter/OFL.txt): tabular digits, clear at small sizes.
  { family: 'Inter-Medium', path: './assets/fonts/inter/Inter-Medium.ttf' },
  { family: 'Inter-SemiBold', path: './assets/fonts/inter/Inter-SemiBold.ttf' },
  { family: 'Inter-Bold', path: './assets/fonts/inter/Inter-Bold.ttf' },
  // Plus Jakarta Sans for display headlines and their lines (SIL OFL 1.1,
  // assets/fonts/plus-jakarta-sans/OFL.txt, github.com/tokotype/PlusJakartaSans): Home's banners.
  { family: 'PlusJakartaSans-Medium', path: './assets/fonts/plus-jakarta-sans/PlusJakartaSans-Medium.ttf' },
  { family: 'PlusJakartaSans-SemiBold', path: './assets/fonts/plus-jakarta-sans/PlusJakartaSans-SemiBold.ttf' },
  { family: 'PlusJakartaSans-Bold', path: './assets/fonts/plus-jakarta-sans/PlusJakartaSans-Bold.ttf' },
] as const;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Perpal',
  slug: 'perpal',
  owner: 'perpal',
  version: '0.1.2',
  scheme: URL_SCHEME,
  orientation: 'default',
  userInterfaceStyle: 'light',
  // New architecture is always enabled on SDK 57; the config key no longer exists.
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: IOS_BUNDLE_IDENTIFIER,
    supportsTablet: false,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: ANDROID_PACKAGE,
    predictiveBackGestureEnabled: false,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon-foreground.png',
      backgroundColor: BACKGROUND,
    },
  },
  updates: {
    url: 'https://u.expo.dev/0eadd12d-2151-4907-931e-774656309e72',
  },
  // Expo's native fingerprint is the OTA compatibility authority.
  runtimeVersion: { policy: 'fingerprint' },
  plugins: [
    'expo-router',
    'expo-asset',
    'expo-image',
    [
      'expo-navigation-bar',
      {
        // Dark buttons on the light theme.
        style: 'dark',
        enforceContrast: false,
      },
    ],
    'expo-secure-store',
    'expo-status-bar',
    [
      'expo-font',
      {
        ios: { fonts: APP_FONTS.map((font) => font.path) },
        android: {
          fonts: APP_FONTS.map((font) => ({
            fontFamily: font.family,
            fontDefinitions: [{ path: font.path, weight: 400 }],
          })),
        },
      },
    ],
    [
      'expo-splash-screen',
      {
        // Keep the system surface solid until React can draw the animated face.
        image: './assets/splash-icon.png',
        imageWidth: 200,
        resizeMode: 'contain',
        backgroundColor: LAUNCH_BACKGROUND,
      },
    ],
    [
      'expo-local-authentication',
      {
        faceIDPermission: 'Perpal uses device authentication to protect private trading actions.',
      },
    ],
    [
      'expo-build-properties',
      {
        android: {
          buildArchs: ['arm64-v8a'],
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          useLegacyPackaging: false,
        },
      },
    ],
    // These two Gradle properties are not exposed by expo-build-properties.
    // Keep them in a small plugin because `android/` is regenerated by Prebuild.
    './plugins/withAndroidReleaseTuning',
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: false,
  },
  extra: {
    eas: {
      projectId: '0eadd12d-2151-4907-931e-774656309e72',
    },
  },
});
