import { readFileSync, writeFileSync } from 'node:fs';
import { patchWalletHandoff } from './mobile-wallet-adapter-handoff.mjs';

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

const bridgePath = 'android/src/main/java/com/solanamobile/mobilewalletadapter/reactnative/SolanaMobileWalletAdapterModule.kt';
const bridgeFile = new URL(bridgePath, adapter);
const installedBridge = readFileSync(bridgeFile, 'utf8');
const hasSessionTeardown = installedBridge.includes('private suspend fun finishAssociationActivity(');
let bridgeSource = installedBridge;

function patchBridge(original, replacement) {
  if (!hasSessionTeardown) bridgeSource = replaceSource(bridgeSource, bridgePath, original, replacement);
}

function patchBridgeSection(start, end, replacement) {
  if (hasSessionTeardown) return;
  const first = bridgeSource.indexOf(start);
  const last = bridgeSource.indexOf(end, first + start.length);
  if (first < 0 || last < 0) throw new Error(`Review the Mobile Wallet Adapter bridge section: ${start.trim()}`);
  patchBridge(bridgeSource.slice(first, last), replacement);
}

// Android can return RESULT_CANCELED for a wallet launched into a separate task.
// Keep the verified caller identity, and use the socket for the entire session outcome.
patchBridge(`                reactApplicationContext.currentActivity?.apply {
                    startActivityForResult(intent, REQUEST_LOCAL_ASSOCIATION)
                } ?: throw NullPointerException(
                    "Could not find a current activity from which to launch a local association"
                )`, `                withContext(Dispatchers.Main) {
                    val caller = checkNotNull(reactApplicationContext.currentActivity) {
                        "Could not find a current activity from which to launch a local association"
                    }
                    caller.startActivityForResult(intent, REQUEST_LOCAL_ASSOCIATION)
                }`);
patchBridge('import android.app.Activity\nimport android.content.ActivityNotFoundException\nimport android.content.Intent\nimport android.net.Uri',
  'import android.content.ActivityNotFoundException\nimport android.net.Uri');
patchBridge(`    private var sessionState: SessionState? = null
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
patchBridge(`            true
        )

    init {
        reactContext.addActivityEventListener(mActivityEventListener)
    }

    override fun getName(): String {`, `            true
        )

    override fun getName(): String {`);
patchBridge(`                    sessionTaskId = headlessJsTaskContext.startTask(sessionBackgroundTaskConfig)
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
patchBridge('        sessionState = null\n        associationResultCallback = null\n        if (mutex.isLocked)',
  '        sessionState = null\n        if (mutex.isLocked)');
patchBridge(`                val client = localAssociation.start()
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
patchBridge(`            Arguments.createMap(),
            0,
            true`, `            Arguments.createMap(),
            5 * 60 * 1000L,
            true`);
patchBridge(`        val localAssociation: LocalAssociationScenario,
    )`, `        val localAssociation: LocalAssociationScenario,
        val backgroundTaskId: Int?,
        val closeAfterApproval: Boolean,
    )`);
patchBridge('                val uriPrefix = config?.getString("baseUri")?.let { Uri.parse(it) }',
  `                val uriPrefix = config?.getString("baseUri")?.let { Uri.parse(it) }
                val closeAfterApproval = config?.hasKey("closeAfterApproval") == true &&
                    config.getBoolean("closeAfterApproval")`);
patchBridge('                sessionState = SessionState(client, localAssociation)',
  '                sessionState = SessionState(client, localAssociation, sessionTaskId, closeAfterApproval)');
patchBridge(`            val headlessJsTaskContext = HeadlessJsTaskContext.getInstance(reactApplicationContext)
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
patchBridge('    private fun cleanup() {', `    private fun finishHeadlessTask(taskId: Int?) {
        if (taskId == null) return
        HeadlessJsTaskContext.getInstance(reactApplicationContext).finishTask(taskId)
    }

    private fun cleanup() {`);

// Wait on IO so a wallet prompt cannot block React Native's native-module thread.
// Close terminal requests natively, including declines, transport failures and timeouts.
patchBridge(`    override fun invoke(method: String, params: ReadableMap?, promise: Promise): Unit =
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
patchBridge(`                try {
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
patchBridge('Log.d(TAG, "startSession with config $config")', 'Log.d(TAG, "startSession")');

patchBridge('import android.content.ActivityNotFoundException\nimport android.net.Uri',
  'import android.app.Activity\nimport android.content.ActivityNotFoundException\nimport android.content.Intent\nimport android.net.Uri\nimport android.os.Build');
patchBridge('import java.util.concurrent.ExecutionException',
  'import java.lang.ref.WeakReference\nimport java.util.concurrent.ExecutionException');
patchBridge(`        val closeAfterApproval: Boolean,
    )`, `        val closeAfterApproval: Boolean,
        val caller: WeakReference<Activity>,
        val needsFreshAuthorization: Boolean,
    ) {
        var closing: Deferred<Unit>? = null
    }`);
patchBridge('private const val REQUEST_LOCAL_ASSOCIATION = 0', `private const val REQUEST_LOCAL_ASSOCIATION = 0x4D57
        private const val ERROR_AUTHORIZATION_FAILED = -1`);

patchBridge(`            var sessionTaskId: Int? = null
            val headlessJsTaskContext = HeadlessJsTaskContext.getInstance(reactApplicationContext)
            try {`, `            var sessionTaskId: Int? = null
            var association: LocalAssociationScenario? = null
            var caller: WeakReference<Activity>? = null
            var needsFreshAuthorization = false
            try {
                val headlessJsTaskContext = HeadlessJsTaskContext.getInstance(reactApplicationContext)`);
patchBridgeSection('                val intent =', '                val sessionPropertiesMap', `                association = localAssociation
                withContext(Dispatchers.Main) {
                    val activity = checkNotNull(reactApplicationContext.currentActivity) {
                        "Could not find a current activity from which to launch a local association"
                    }
                    sessionTaskId = headlessJsTaskContext.startTask(sessionBackgroundTaskConfig)
                    needsFreshAuthorization = launchAssociation(activity, uriPrefix, localAssociation)
                    caller = WeakReference(activity)
                }
                val client = localAssociation.start()
                    .get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
`);
patchBridgeSection('                promise.resolve(sessionPropertiesMap)', '    @ReactMethod\n    override fun invoke', `                sessionState = SessionState(
                    client, localAssociation, sessionTaskId, closeAfterApproval,
                    checkNotNull(caller), needsFreshAuthorization,
                )
                promise.resolve(sessionPropertiesMap)
            } catch (error: Exception) {
                try {
                    association?.let { closeAssociation(it, caller) }
                } finally {
                    releaseSession(sessionTaskId)
                }
                val cause = (error as? ExecutionException)?.cause ?: error
                Log.w(TAG, "Wallet association failed: \u0024{cause.javaClass.simpleName}")
                when (cause) {
                    is ActivityNotFoundException ->
                        promise.reject("ERROR_WALLET_NOT_FOUND", "No compatible wallet found.")
                    is TimeoutException ->
                        promise.reject("ERROR_SESSION_TIMEOUT", "Wallet connection timed out.")
                    is java.util.concurrent.CancellationException ->
                        promise.reject("ERROR_SESSION_CLOSED", "Wallet connection closed.")
                    else ->
                        promise.reject("ERROR_ILLEGAL_TRANSPORT_STATE", "Wallet connection interrupted.")
                }
            }
        }
    }

    private fun launchAssociation(caller: Activity, uri: Uri?, association: LocalAssociationScenario): Boolean {
        if (uri?.scheme == "https" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val appLink = LocalAssociationIntentCreator
                .createAssociationIntent(uri, association.port, association.session)
                .addFlags(Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER or Intent.FLAG_ACTIVITY_REQUIRE_DEFAULT)
            try {
                caller.startActivityForResult(appLink, REQUEST_LOCAL_ASSOCIATION)
                return false
            } catch (_: ActivityNotFoundException) {
                // An unavailable app link must not open a browser for a wallet request.
            }
        }
        val walletIntent = LocalAssociationIntentCreator
            .createAssociationIntent(null, association.port, association.session)
        caller.startActivityForResult(walletIntent, REQUEST_LOCAL_ASSOCIATION)
        return uri != null
    }

`);

patchBridge('        val signing = method == "sign_transactions" || method == "sign_messages"', `        val hasAuthToken = (method == "authorize" || method == "reauthorize") &&
            params?.hasKey("auth_token") == true
        if (state.needsFreshAuthorization && hasAuthToken) {
            // The standard handoff may open a different wallet. Renew access without sharing the old token.
            val userInfo = Arguments.createMap()
            userInfo.putInt("jsonRpcErrorCode", ERROR_AUTHORIZATION_FAILED)
            promise.reject("JSON_RPC_ERROR", "Wallet access needs renewal.", userInfo)
            return
        }
        val signing = method == "sign_transactions" || method == "sign_messages" ||
            method == "sign_and_send_transactions"`);
patchBridge('if (state.closeAfterApproval && signing) closeWalletAssociation(state)', `val canRenew = cause.code == ERROR_AUTHORIZATION_FAILED && hasAuthToken
                    if (state.closeAfterApproval && !canRenew) closeWalletAssociation(state)`);
patchBridgeSection('    private fun closeWalletAssociation(', '\n}', `    // The wallet result and the SDK's finally block share one teardown.
    private fun closeWalletAssociation(state: SessionState): Deferred<Unit> = synchronized(state) {
        state.closing ?: async {
            closeAssociation(state.localAssociation, state.caller)
        }.also { state.closing = it }
    }

    private suspend fun closeAssociation(
        association: LocalAssociationScenario,
        caller: WeakReference<Activity>?,
    ) {
        try {
            association.close().get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
        } catch (error: Exception) {
            Log.w(TAG, "Wallet association teardown failed: \u0024{error.javaClass.simpleName}")
        } finally {
            finishAssociationActivity(caller)
        }
    }

    private suspend fun finishAssociationActivity(caller: WeakReference<Activity>?) {
        withContext(NonCancellable + Dispatchers.Main) {
            val activity = caller?.get()
            if (activity == null || activity.isDestroyed) return@withContext
            try {
                // Close only the activity Android associated with this launch.
                activity.finishActivity(REQUEST_LOCAL_ASSOCIATION)
            } catch (error: RuntimeException) {
                Log.w(TAG, "Wallet activity teardown failed: \u0024{error.javaClass.simpleName}")
            }
        }
    }

    @ReactMethod
    override fun endSession(promise: Promise) {
        val state = sessionState
        if (state == null) {
            promise.resolve(true)
            return
        }
        launch {
            Log.d(TAG, "endSession")
            try {
                closeWalletAssociation(state).await()
            } finally {
                synchronized(state) {
                    if (sessionState === state) releaseSession(state.backgroundTaskId)
                }
                promise.resolve(true)
            }
        }
    }

    private fun releaseSession(taskId: Int?) {
        try {
            if (taskId != null) {
                HeadlessJsTaskContext.getInstance(reactApplicationContext).finishTask(taskId)
            }
        } catch (error: RuntimeException) {
            Log.w(TAG, "Wallet background task teardown failed: \u0024{error.javaClass.simpleName}")
        } finally {
            sessionState = null
            mutex.unlock()
        }
    }`);

bridgeSource = patchWalletHandoff(bridgeSource, (source, original, replacement) =>
  replaceSource(source, bridgePath, original, replacement));
if (bridgeSource !== installedBridge) writeFileSync(bridgeFile, bridgeSource);
