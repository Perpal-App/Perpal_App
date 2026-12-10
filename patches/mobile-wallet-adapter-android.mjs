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

const bridge = 'android/src/main/java/com/solanamobile/mobilewalletadapter/reactnative/SolanaMobileWalletAdapterModule.kt';

// Preserve the native caller identity used by MWA to verify Perpal's Digital Asset Links.
replace(bridge, `                reactApplicationContext.currentActivity?.apply {
                    startActivityForResult(intent, REQUEST_LOCAL_ASSOCIATION)
                } ?: throw NullPointerException(
                    "Could not find a current activity from which to launch a local association"
                )`, `                withContext(Dispatchers.Main) {
                    val caller = checkNotNull(reactApplicationContext.currentActivity) {
                        "Could not find a current activity from which to launch a local association"
                    }
                    caller.startActivityForResult(intent, walletRequest)
                }`);

// Once connected, the MWA socket owns the outcome. A wallet may finish its activity
// with RESULT_CANCELED after sending an approved signature on the socket.
replace(bridge, '    private var sessionState: SessionState? = null',
  '    @Volatile private var sessionState: SessionState? = null');
replace(bridge, 'private const val REQUEST_LOCAL_ASSOCIATION = 0',
  'private const val FIRST_WALLET_REQUEST = 0x4D00');
replace(bridge, '    private var associationResultCallback: ((Int) -> Unit)? = null', `    private var nextWalletRequest = FIRST_WALLET_REQUEST
    @Volatile private var associationResultCallback: ((Int, Int) -> Unit)? = null`);
replace(bridge, `                if (requestCode == REQUEST_LOCAL_ASSOCIATION)
                    associationResultCallback?.invoke(resultCode)`,
  '                associationResultCallback?.invoke(requestCode, resultCode)');
replace(bridge, `                associationResultCallback = { resultCode ->
                    if (resultCode == Activity.RESULT_CANCELED) {`, `                val walletRequest = nextWalletRequest
                nextWalletRequest = if (walletRequest == 0x4DFF) FIRST_WALLET_REQUEST else walletRequest + 1
                associationResultCallback = result@ { requestCode, resultCode ->
                    if (requestCode != walletRequest) return@result
                    if (resultCode == Activity.RESULT_CANCELED && sessionState == null) {`);
replace(bridge, '"Session not established: Local association cancelled by user",',
  '"ERROR_ASSOCIATION_CANCELLED",');
replace(bridge, `                val client = localAssociation.start()
                    .get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)`, `                val client = try {
                    localAssociation.start().get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
                } catch (e: Exception) {
                    runCatching { localAssociation.close() }
                    throw e
                }`);

// The SDK closes the MWA session in transact's finally block. Surface the wallet's
// result while native teardown completes, keeping the mutex until the socket closes.
replace(bridge, `                try {
                    it.localAssociation
                        .close()
                        .get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
                    cleanup()
                    promise.resolve(true)
                } catch (e: TimeoutException) {
                    Log.e(TAG, "Timed out waiting for local association to close", e)
                    cleanup()
                    promise.reject("Failed to end session", e)
                } catch (e: Throwable) {
                    Log.e(TAG, "Failed to end session", e)
                    cleanup()
                    promise.reject("Failed to end session", e)
                }`, `                val closed = try {
                    it.localAssociation.close()
                } catch (e: Exception) {
                    Log.w(TAG, "Wallet association close failed: \u0024{e.javaClass.simpleName}")
                    null
                }
                promise.resolve(true)
                try {
                    closed?.get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
                } catch (e: Exception) {
                    Log.w(TAG, "Wallet association teardown failed: \u0024{e.javaClass.simpleName}")
                } finally {
                    cleanup()
                }`);

// Socket errors must reject the JS request so transact can release the association.
replace(bridge, '                } else {\n                    throw e\n                }',
  '                } else {\n                    promise.reject(e)\n                }');

// These arguments can contain wallet authorization tokens and serialized transactions.
replace(bridge, 'Log.d(TAG, "startSession with config $config")', 'Log.d(TAG, "startSession")');
replace(bridge, 'Log.d(TAG, "invoke `$method` with params $params")', 'Log.d(TAG, "invoke `$method`")');
replace(bridge, 'Log.e(TAG, "Failed to invoke `$method` with params $params", e)',
  'Log.e(TAG, "Wallet request failed: ${e.javaClass.simpleName}")');
