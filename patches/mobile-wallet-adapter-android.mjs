import { readFileSync, writeFileSync } from 'node:fs';

const adapter = new URL('../node_modules/@solana-mobile/mobile-wallet-adapter-protocol/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', adapter), 'utf8'));

if (version !== '3.0.2') throw new Error(`Review the Mobile Wallet Adapter compatibility patch for ${version}.`);

function replaceSource(source, relativePath, original, replacement) {
  if (source.includes(replacement)) return source;
  if (source.split(original).length !== 2) throw new Error(`Review the Mobile Wallet Adapter patch for ${relativePath}.`);
  return source.replace(original, replacement);
}

function replace(relativePath, original, replacement) {
  const file = new URL(relativePath, adapter);
  const source = readFileSync(file, 'utf8');
  const patched = replaceSource(source, relativePath, original, replacement);
  if (source !== patched) writeFileSync(file, patched);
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

// Keep the React instance available until the Android association releases its bounded task.
replace('lib/esm/index.native.js', `AppRegistry.registerHeadlessTask("SolanaMobileWalletAdapterSessionBackgroundTask", () => {
	return async () => {};
});`, `AppRegistry.registerHeadlessTask("SolanaMobileWalletAdapterSessionBackgroundTask", () => {
	return () => new Promise(() => {});
});`);

const bridgeName = 'SolanaMobileWalletAdapterModule.kt';
const bridge = new URL(`android/src/main/java/com/solanamobile/mobilewalletadapter/reactnative/${bridgeName}`, adapter);
const sourceFile = new URL(`./android/${bridgeName}`, import.meta.url);
const replacement = readFileSync(sourceFile, 'utf8');
if (readFileSync(bridge, 'utf8') !== replacement) writeFileSync(bridge, replacement);
