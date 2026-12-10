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

// Wait on IO so a wallet prompt cannot block React Native's native-module thread.
// Close terminal requests natively, including declines, transport failures and timeouts.
replace(bridge, `    override fun invoke(method: String, params: ReadableMap?, promise: Promise): Unit =
        sessionState?.let {
            Log.d(TAG, "invoke \`\u0024method\` with params \u0024params")
            try {
                val result = it.client
                    .methodCall(method, convertMapToJson(params), CLIENT_TIMEOUT_MS)
                    .get() as JSONObject
                promise.resolve(convertJsonToMap(result))
            } catch (e: ExecutionException) {
                val cause = e.cause
                if (cause is JsonRpc20Client.JsonRpc20RemoteException) {
                    val userInfo = Arguments.createMap()
                    userInfo.putInt("jsonRpcErrorCode", cause.code)
                    promise.reject("JSON_RPC_ERROR", cause, userInfo)
                } else if (cause is TimeoutException) {
                    promise.reject("Timed out waiting for response", e)
                } else {
                    throw e
                }
            } catch (e: Throwable) {
                Log.e(TAG, "Failed to invoke \`\u0024method\` with params \u0024params", e)
                promise.reject(e)
            }
        } ?: throw NullPointerException(
            "Tried to invoke \`\u0024method\` without an active session"
        )`, `    override fun invoke(method: String, params: ReadableMap?, promise: Promise) {
        val state = sessionState
        if (state == null) {
            promise.reject("ERROR_SESSION_CLOSED", "Wallet connection closed.")
            return
        }
        val signing = method == "sign_transactions" || method == "sign_messages"
        launch {
            Log.d(TAG, "Wallet RPC started: \u0024method")
            try {
                val result = state.client
                    .methodCall(method, convertMapToJson(params), CLIENT_TIMEOUT_MS)
                    .get(CLIENT_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS) as JSONObject
                val response = convertJsonToMap(result)
                val signedIn = method == "authorize" && params?.hasKey("sign_in_payload") == true &&
                    result.optJSONObject("sign_in_result") != null
                Log.d(TAG, "Wallet RPC completed: \u0024method")
                if (state.closeAfterApproval && (signing || signedIn)) {
                    closeWalletAssociation(state)
                }
                promise.resolve(response)
            } catch (error: Exception) {
                val cause = if (error is ExecutionException) error.cause ?: error else error
                if (cause is JsonRpc20Client.JsonRpc20RemoteException) {
                    Log.d(TAG, "Wallet RPC rejected: \u0024method (\u0024{cause.code})")
                    if (state.closeAfterApproval && signing) closeWalletAssociation(state)
                    val userInfo = Arguments.createMap()
                    userInfo.putInt("jsonRpcErrorCode", cause.code)
                    promise.reject("JSON_RPC_ERROR", "Wallet rejected the request.", userInfo)
                } else {
                    Log.w(TAG, "Wallet RPC interrupted: \u0024method (\u0024{cause.javaClass.simpleName})")
                    closeWalletAssociation(state)
                    when (cause) {
                        is TimeoutException -> promise.reject("ERROR_SESSION_TIMEOUT", "Wallet approval timed out.")
                        is java.util.concurrent.CancellationException ->
                            promise.reject("ERROR_SESSION_CLOSED", "Wallet connection closed.")
                        else -> promise.reject("ERROR_ILLEGAL_TRANSPORT_STATE", "Wallet connection interrupted.")
                    }
                }
            }
        }
    }

    private fun closeWalletAssociation(state: SessionState) {
        try {
            state.localAssociation.close()
        } catch (e: Exception) {
            Log.w(TAG, "Wallet association close failed: \u0024{e.javaClass.simpleName}")
        }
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
                    finishHeadlessTask(it.backgroundTaskId)
                    cleanup()
                }`);

// The original arguments can contain wallet authorization tokens.
replace(bridge, 'Log.d(TAG, "startSession with config $config")', 'Log.d(TAG, "startSession")');
