import type { ConfigContext, ExpoConfig } from 'expo/config';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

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
// Match colors.launchBackdrop so the system splash and the first React frame blend.
const LAUNCH_BACKGROUND = '#A78BFA';
/** The app icon gradient's violet foot (`assets/appIcon`), behind the Android adaptive foreground. */
const ICON_BACKGROUND = '#9B5AFF';
/** The brand violet (`light.solid`): Android tints the notification's small icon and app name with it. */
const NOTIFICATION_ACCENT = '#7F45EC';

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
] as const;

function androidGoogleServices(projectRoot: string) {
  const easFile = process.env.GOOGLE_SERVICES_JSON;
  if (easFile) return { googleServicesFile: easFile };
  const localFile = './google-services.json';
  return existsSync(join(projectRoot, localFile)) ? { googleServicesFile: localFile } : {};
}

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Perpal',
  slug: 'perpal',
  owner: 'perpal',
  version: '0.1.2',
  scheme: URL_SCHEME,
  orientation: 'default',
  userInterfaceStyle: 'light',
  // New architecture is always enabled on SDK 57; the config key no longer exists.
  // The app icon: the Perpal "P" on its violet gradient (`assets/appIcon`, exported per platform).
  icon: './assets/appIcon/apple-devices/AppIcon.appiconset/icon-ios-1024x1024.png',
  ios: {
    bundleIdentifier: IOS_BUNDLE_IDENTIFIER,
    supportsTablet: false,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: ANDROID_PACKAGE,
    ...androidGoogleServices(projectRoot),
    predictiveBackGestureEnabled: false,
    icon: './assets/appIcon/android/playstore-icon.png',
    // The foreground is the full icon, gradient and "P", edge to edge; the background is its own violet
    // foot, so a launcher that shows past the foreground's edge shows the same colour.
    adaptiveIcon: {
      foregroundImage: './assets/appIcon/android/mipmap-xxxhdpi/ic_launcher_foreground.png',
      backgroundColor: ICON_BACKGROUND,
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
      'expo-notifications',
      {
        defaultChannel: 'price-alerts',
        // Android draws a notification's small icon as a silhouette: the "P" alone, white on transparent,
        // traced from the app icon, so the status bar and the notification show the mark, not a grey square.
        icon: './assets/appIcon/android/notification-icon.png',
        color: NOTIFICATION_ACCENT,
      },
    ],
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
    './plugins/withAndroidWebViewStartup',
    './plugins/withAndroidNoFocusHighlight',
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
