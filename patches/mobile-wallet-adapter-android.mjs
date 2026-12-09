import { readFileSync, writeFileSync } from 'node:fs';

const adapter = new URL('../node_modules/@solana-mobile/mobile-wallet-adapter-protocol/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', adapter), 'utf8'));

if (version !== '3.0.2') throw new Error(`Review the Mobile Wallet Adapter compatibility patch for ${version}.`);

function replace(relativePath, original, replacement) {
  const file = new URL(relativePath, adapter);
  const source = readFileSync(file, 'utf8');
  if (source.includes(replacement)) return;
  if (source.split(original).length !== 2) throw new Error(`Review the Mobile Wallet Adapter patch for ${relativePath}.`);
  writeFileSync(file, source.replace(original, replacement));
}

// Android Gradle Plugin 8 requires the library namespace in Gradle.
replace('android/build.gradle', 'android {\n', "android {\n  namespace 'com.solanamobile.mobilewalletadapter.reactnative'\n");
replace(
  'android/src/main/AndroidManifest.xml',
  'xmlns:android="http://schemas.android.com/apk/res/android"\n          package="com.solanamobile.mobilewalletadapter.reactnative">',
  'xmlns:android="http://schemas.android.com/apk/res/android">',
);

// The SDK already checks for an absent bridge. Let that check run on older development binaries.
replace(
  'lib/esm/index.native.js',
  'TurboModuleRegistry.getEnforcing("SolanaMobileWalletAdapter")',
  'TurboModuleRegistry.get("SolanaMobileWalletAdapter")',
);
