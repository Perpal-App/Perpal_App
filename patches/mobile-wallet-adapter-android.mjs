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

// Android can return RESULT_CANCELED for a wallet launched into a separate task.
// Keep the verified caller identity, and use the socket for the entire session outcome.
replace(bridge, `                reactApplicationContext.currentActivity?.apply {
                    startActivityForResult(intent, REQUEST_LOCAL_ASSOCIATION)
                } ?: throw NullPointerException(
                    "Could not find a current activity from which to launch a local association"
                )`, `                withContext(Dispatchers.Main) {
                    val caller = checkNotNull(reactApplicationContext.currentActivity) {
                        "Could not find a current activity from which to launch a local association"
                    }
                    caller.startActivityForResult(intent, REQUEST_LOCAL_ASSOCIATION)
                }`);
replace(bridge, 'import android.app.Activity\nimport android.content.ActivityNotFoundException\nimport android.content.Intent\nimport android.net.Uri',
  'import android.content.ActivityNotFoundException\nimport android.net.Uri');
replace(bridge, `    private var sessionState: SessionState? = null
    private var associationResultCallback: ((Int) -> Unit)? = null

    private val mActivityEventListener: ActivityEventListener =
        object : BaseActivityEventListener() {
            override fun onActivityResult(
                activity: Activity,
                requestCode: Int,
                resultCode: Int,
                data: Intent?
            ) {
                if (requestCode == REQUEST_LOCAL_ASSOCIATION)
                    associationResultCallback?.invoke(resultCode)
            }
        }

    private val sessionBackgroundTaskConfig
`, `    @Volatile private var sessionState: SessionState? = null

    private val sessionBackgroundTaskConfig
`);
replace(bridge, `            true
        )

    init {
        reactContext.addActivityEventListener(mActivityEventListener)
    }

    override fun getName(): String {`, `            true
        )

    override fun getName(): String {`);
replace(bridge, `                    sessionTaskId = headlessJsTaskContext.startTask(sessionBackgroundTaskConfig)
                }
                associationResultCallback = { resultCode ->
                    if (resultCode == Activity.RESULT_CANCELED) {
                        Log.d(TAG, "Local association cancelled by user, ending session")
                        promise.reject(
                            "Session not established: Local association cancelled by user",
                            LocalAssociationScenario.ConnectionFailedException(
                                "Local association cancelled by user"
                            )
                        )
                        localAssociation.close()
                    }

                    // stop the headless js task, regardless if the association was successful or not
                    finishHeadlessTask(sessionTaskId)
                }
                withContext(Dispatchers.Main) {`, `                    sessionTaskId = headlessJsTaskContext.startTask(sessionBackgroundTaskConfig)
                }
                withContext(Dispatchers.Main) {`);
replace(bridge, '        sessionState = null\n        associationResultCallback = null\n        if (mutex.isLocked)',
  '        sessionState = null\n        if (mutex.isLocked)');
replace(bridge, `                val client = localAssociation.start()
                    .get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)`, `                val client = try {
                    localAssociation.start().get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
                } catch (e: Exception) {
                    runCatching { localAssociation.close() }
                    throw e
                }`);

// The SDK's no-op task completes before Android backgrounds React Native. Keep it
// active until the native association releases it, with a bound for an abandoned JS call.
replace('lib/esm/index.native.js', `AppRegistry.registerHeadlessTask("SolanaMobileWalletAdapterSessionBackgroundTask", () => {
	return async () => {};
});`, `AppRegistry.registerHeadlessTask("SolanaMobileWalletAdapterSessionBackgroundTask", () => {
	return () => new Promise(() => {});
});`);
replace(bridge, `            Arguments.createMap(),
            0,
            true`, `            Arguments.createMap(),
            5 * 60 * 1000L,
            true`);
replace(bridge, `        val localAssociation: LocalAssociationScenario,
    )`, `        val localAssociation: LocalAssociationScenario,
        val backgroundTaskId: Int?,
        val closeAfterApproval: Boolean,
    )`);
replace(bridge, '                val uriPrefix = config?.getString("baseUri")?.let { Uri.parse(it) }',
  `                val uriPrefix = config?.getString("baseUri")?.let { Uri.parse(it) }
                val closeAfterApproval = config?.hasKey("closeAfterApproval") == true &&
                    config.getBoolean("closeAfterApproval")`);
replace(bridge, '                sessionState = SessionState(client, localAssociation)',
  '                sessionState = SessionState(client, localAssociation, sessionTaskId, closeAfterApproval)');
replace(bridge, `            val headlessJsTaskContext = HeadlessJsTaskContext.getInstance(reactApplicationContext)
            val finishHeadlessTask = { taskId: Int? ->
                try {
                    if (taskId != null && headlessJsTaskContext.isTaskRunning(taskId)) {
                        headlessJsTaskContext.finishTask(taskId)
                    }
                    // fix for Expo 52/RN 0.72/0.73 where the older kotlin/gradle toolchain complains\x20
                    // about the above if statement being used as an expression. Explicitly returning\x20
                    // Unit here tells the compiler that the above if is not an expression
                    Unit
                } catch (e: Exception) {
                    Log.w(TAG, "Failed to finish headless JS task", e)
                }
            }
            try {`, `            val headlessJsTaskContext = HeadlessJsTaskContext.getInstance(reactApplicationContext)
            try {`);
replace(bridge, '    private fun cleanup() {', `    private fun finishHeadlessTask(taskId: Int?) {
        if (taskId == null) return
        HeadlessJsTaskContext.getInstance(reactApplicationContext).finishTask(taskId)
    }

    private fun cleanup() {`);

// For Perpal's single-approval flows, close as soon as the final RPC result is
// captured natively. An authorization without a SIWS result can still sign a message.
replace(bridge, '                promise.resolve(convertJsonToMap(result))', `                val response = convertJsonToMap(result)
                val approved = when (method) {
                    "sign_transactions", "sign_messages" -> true
                    "authorize" -> params?.hasKey("sign_in_payload") == true &&
                        result.optJSONObject("sign_in_result") != null
                    else -> false
                }
                if (it.closeAfterApproval && approved) {
                    try {
                        it.localAssociation.close()
                        Log.d(TAG, "Wallet approval received, closing association")
                    } catch (e: Exception) {
                        Log.w(TAG, "Wallet association close failed: \u0024{e.javaClass.simpleName}")
                    }
                }
                promise.resolve(response)`);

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
                    finishHeadlessTask(it.backgroundTaskId)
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
