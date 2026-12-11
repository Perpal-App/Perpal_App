// Copyright 2022 Solana Mobile Inc.
// SPDX-License-Identifier: Apache-2.0
// Modified by Perpal for @solana-mobile/mobile-wallet-adapter-protocol 3.0.2.
package com.solanamobile.mobilewalletadapter.reactnative

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.common.LifecycleState
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.solana.mobilewalletadapter.clientlib.protocol.JsonRpc20Client
import com.solana.mobilewalletadapter.clientlib.protocol.MobileWalletAdapterClient
import com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationIntentCreator
import com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationScenario
import com.solana.mobilewalletadapter.common.protocol.SessionProperties.ProtocolVersion
import com.solanamobile.mobilewalletadapter.reactnative.JSONSerializationUtils.convertJsonToMap
import com.solanamobile.mobilewalletadapter.reactnative.JSONSerializationUtils.convertMapToJson
import java.lang.ref.WeakReference
import java.util.concurrent.CancellationException
import java.util.concurrent.ExecutionException
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

class SolanaMobileWalletAdapterModule(private val context: ReactApplicationContext) :
    SolanaMobileWalletAdapterSpec(context), LifecycleEventListener {

    companion object {
        const val NAME = "SolanaMobileWalletAdapter"
        private const val TAG = "SolanaMobileWalletAdapterModule"
        private const val REQUEST_LOCAL_ASSOCIATION = 0x4D57
        private const val ASSOCIATION_MS = 30_000L
        private const val RPC_MS = 90_000L
        private const val CONNECTION_AND_APPROVAL_MS = 180_000L
        private const val TEARDOWN_MS = 2_000L
        private const val RETURN_GRACE_MS = 1_500L
        private const val AUTHORIZATION_FAILED = -1
    }

    private class Failure(val code: String, message: String) : Exception(message)

    private class Attempt(val expiresAtMs: Long?) {
        val startedAt = SystemClock.elapsedRealtime()
        private val budget = expiresAtMs?.let { (it - System.currentTimeMillis()).coerceIn(0, CONNECTION_AND_APPROVAL_MS) }
            ?: CONNECTION_AND_APPROVAL_MS
        var scenario: LocalAssociationScenario? = null
        var client: MobileWalletAdapterClient? = null
        var pending: Future<*>? = null
        var teardown: Deferred<Unit>? = null
        var failure: Failure? = null
        var taskId: Int? = null
        var requiresFreshAuthorization = false
        // These three fields are owned by Android's main thread.
        var caller: WeakReference<Activity>? = null
        var hostPaused = false
        var returnCheck: Job? = null

        fun remainingMs(): Long = budget - (SystemClock.elapsedRealtime() - startedAt)

        fun expired(): Boolean = remainingMs() <= 0 ||
            (expiresAtMs != null && System.currentTimeMillis() >= expiresAtMs)
    }

    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val active = AtomicReference<Attempt?>()

    init {
        context.addLifecycleEventListener(this)
    }

    override fun getName() = NAME

    @ReactMethod
    override fun startSession(config: ReadableMap?, promise: Promise) {
        val expiry = config?.takeIf { it.hasKey("approvalExpiresAtMs") }?.getDouble("approvalExpiresAtMs")?.toLong()
        val attempt = Attempt(expiry)
        if (!active.compareAndSet(null, attempt)) {
            promise.reject("ERROR_SESSION_BUSY", "Wallet approval in progress.")
            return
        }
        Log.d(TAG, "Wallet handoff requested")
        scope.launch {
            try {
                val association = synchronized(attempt) {
                    checkOpen(attempt)
                    LocalAssociationScenario(RPC_MS.toInt()).also { attempt.scenario = it }
                }
                withContext(Dispatchers.Main) {
                    synchronized(attempt) {
                        checkOpen(attempt)
                        val activity = context.currentActivity
                        if (context.lifecycleState != LifecycleState.RESUMED || activity == null || activity.isFinishing || activity.isDestroyed) {
                            throw Failure("ERROR_HOST_NOT_RESUMED", "Open Perpal to continue.")
                        }
                        attempt.caller = WeakReference(activity)
                        attempt.taskId = HeadlessJsTaskContext.getInstance(context).startTask(HeadlessJsTaskConfig(
                            "SolanaMobileWalletAdapterSessionBackgroundTask",
                            Arguments.createMap(), CONNECTION_AND_APPROVAL_MS + TEARDOWN_MS, true,
                        ))
                        val uri = config?.getString("baseUri")?.let(Uri::parse)
                        attempt.requiresFreshAuthorization = launchAssociation(activity, uri, association)
                    }
                }
                Log.d(TAG, "Wallet activity requested after ${SystemClock.elapsedRealtime() - attempt.startedAt}ms")
                val client = await(attempt, ASSOCIATION_MS) { association.start() }
                synchronized(attempt) {
                    checkOpen(attempt)
                    attempt.client = client
                    val properties = Arguments.createMap()
                    properties.putString("protocol_version", when (association.session.sessionProperties.protocolVersion) {
                        ProtocolVersion.LEGACY -> "legacy"
                        ProtocolVersion.V1 -> "v1"
                    })
                    Log.d(TAG, "Wallet session established after ${SystemClock.elapsedRealtime() - attempt.startedAt}ms")
                    promise.resolve(properties)
                }
            } catch (error: Exception) {
                val failure = failureFor(attempt, error, "Wallet connection timed out.")
                stop(attempt, failure).await()
                active.compareAndSet(attempt, null)
                promise.reject(failure.code, failure.message)
            }
        }
    }

    @ReactMethod
    override fun invoke(method: String, params: ReadableMap?, promise: Promise) {
        val attempt = active.get()
        if (attempt == null) {
            promise.reject("ERROR_SESSION_CLOSED", "Wallet connection closed.")
            return
        }
        scope.launch {
            val usesToken = (method == "authorize" || method == "reauthorize") && params?.hasKey("auth_token") == true
            try {
                val client = synchronized(attempt) {
                    checkOpen(attempt)
                    if (usesToken && attempt.requiresFreshAuthorization) {
                        promise.reject("ERROR_WALLET_AUTH_REQUIRED", "Wallet access needs renewal.")
                        return@launch
                    }
                    attempt.client ?: throw Failure("ERROR_SESSION_CLOSED", "Wallet connection closed.")
                }
                Log.d(TAG, "Wallet RPC started: $method")
                val result = await(attempt, RPC_MS) {
                    val timeout = minOf(RPC_MS, attempt.remainingMs()).coerceAtLeast(1)
                    client.methodCall(method, convertMapToJson(params), timeout.toInt())
                } as JSONObject
                synchronized(attempt) {
                    checkOpen(attempt)
                    val signedIn = method == "authorize" && params?.hasKey("sign_in_payload") == true &&
                        result.optJSONObject("sign_in_result") != null
                    val signed = method == "sign_transactions" || method == "sign_messages" || method == "sign_and_send_transactions"
                    Log.d(TAG, "Wallet RPC completed: $method")
                    if (signed || signedIn) stop(attempt)
                    promise.resolve(convertJsonToMap(result))
                }
            } catch (error: Exception) {
                val cause = (error as? ExecutionException)?.cause ?: error
                val protocolError = cause as? JsonRpc20Client.JsonRpc20RemoteException
                val interruption = synchronized(attempt) { attempt.failure }
                if (protocolError != null && interruption == null && !attempt.expired()) {
                    Log.d(TAG, "Wallet RPC rejected: $method (${protocolError.code})")
                    if (!(usesToken && protocolError.code == AUTHORIZATION_FAILED)) stop(attempt)
                    rejectProtocol(promise, protocolError.code)
                } else {
                    val failure = failureFor(attempt, error, "Wallet approval timed out.")
                    stop(attempt, failure)
                    promise.reject(failure.code, failure.message)
                }
            }
        }
    }

    @ReactMethod
    override fun endSession(promise: Promise) {
        val attempt = active.get()
        if (attempt == null) {
            promise.resolve(true)
            return
        }
        scope.launch {
            val started = synchronized(attempt) { attempt.client != null }
            stop(attempt, if (started) null else cancelled()).await()
            // A pending start disposes itself before its promise settles. A connected session
            // is released here by the SDK's finally block.
            if (started) active.compareAndSet(attempt, null)
            promise.resolve(true)
        }
    }

    override fun onHostPause() {
        val attempt = active.get() ?: return
        if (attempt.caller?.get() !== context.currentActivity) return
        attempt.hostPaused = true
        attempt.returnCheck?.cancel()
    }

    override fun onHostResume() {
        val attempt = active.get() ?: return
        val caller = attempt.caller?.get() ?: return
        if (!attempt.hostPaused || caller !== context.currentActivity) return
        attempt.returnCheck?.cancel()
        // An Android Activity result can arrive at launch with a separate wallet task.
        // Use a sustained return to the caller and allow the socket result to arrive first.
        attempt.returnCheck = scope.launch(Dispatchers.Main) {
            delay(RETURN_GRACE_MS)
            if (active.get() === attempt && context.lifecycleState == LifecycleState.RESUMED &&
                context.currentActivity === caller && caller.hasWindowFocus()) {
                stop(attempt, cancelled())
            }
        }
    }

    override fun onHostDestroy() {
        active.get()?.let { stop(it, cancelled()) }
    }

    override fun invalidate() {
        context.removeLifecycleEventListener(this)
        active.get()?.let { stop(it, cancelled()) }
        super.invalidate()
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
                // Android has not launched a wallet. Use its ordinary MWA handler selection.
            }
        }
        val intent = LocalAssociationIntentCreator.createAssociationIntent(null, association.port, association.session)
        caller.startActivityForResult(intent, REQUEST_LOCAL_ASSOCIATION)
        return true
    }

    private fun <T> await(attempt: Attempt, limitMs: Long, start: () -> Future<T>): T {
        val pending = synchronized(attempt) {
            checkOpen(attempt)
            check(attempt.pending == null) { "Concurrent wallet RPC" }
            start().also { attempt.pending = it }
        }
        try {
            return pending.get(minOf(limitMs, attempt.remainingMs()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
        } finally {
            synchronized(attempt) { if (attempt.pending === pending) attempt.pending = null }
        }
    }

    private fun checkOpen(attempt: Attempt) {
        attempt.failure?.let { throw it }
        if (attempt.expired()) throw expired(attempt)
        if (attempt.teardown != null) throw Failure("ERROR_SESSION_CLOSED", "Wallet connection closed.")
    }

    private fun stop(attempt: Attempt, failure: Failure? = null): Deferred<Unit> = synchronized(attempt) {
        attempt.teardown ?: run {
            attempt.failure = failure
            val pending = attempt.pending
            val scenario = attempt.scenario
            val taskId = attempt.taskId
            val caller = attempt.caller
            scope.async<Unit> {
                val startedAt = SystemClock.elapsedRealtime()
                try {
                    pending?.cancel(false)
                } catch (error: RuntimeException) {
                    Log.w(TAG, "Wallet request cleanup failed: ${error.javaClass.simpleName}")
                }
                try {
                    scenario?.close()?.get(TEARDOWN_MS, TimeUnit.MILLISECONDS)
                } catch (error: Exception) {
                    Log.w(TAG, "Wallet socket cleanup failed: ${error.javaClass.simpleName}")
                } finally {
                    withContext(Dispatchers.Main) {
                        attempt.returnCheck?.cancel()
                        try {
                            caller?.get()?.takeUnless { it.isDestroyed }?.finishActivity(REQUEST_LOCAL_ASSOCIATION)
                        } catch (error: RuntimeException) {
                            Log.w(TAG, "Wallet activity cleanup failed: ${error.javaClass.simpleName}")
                        }
                        try {
                            if (taskId != null) HeadlessJsTaskContext.getInstance(context).finishTask(taskId)
                        } catch (error: RuntimeException) {
                            Log.w(TAG, "Wallet task cleanup failed: ${error.javaClass.simpleName}")
                        }
                    }
                    Log.d(TAG, "Wallet teardown finished after ${SystemClock.elapsedRealtime() - startedAt}ms")
                }
            }.also { attempt.teardown = it }
        }
    }

    private fun failureFor(attempt: Attempt, error: Exception, timeoutMessage: String): Failure {
        val cause = (error as? ExecutionException)?.cause ?: error
        val failure = synchronized(attempt) { attempt.failure } ?: when {
            cause is Failure -> cause
            attempt.expired() -> expired(attempt)
            cause is ActivityNotFoundException -> Failure("ERROR_WALLET_NOT_FOUND", "No compatible wallet found.")
            cause is TimeoutException -> Failure("ERROR_SESSION_TIMEOUT", timeoutMessage)
            cause is CancellationException -> Failure("ERROR_SESSION_CLOSED", "Wallet connection closed.")
            else -> Failure("ERROR_ILLEGAL_TRANSPORT_STATE", "Wallet connection interrupted.")
        }
        Log.w(TAG, "Wallet session ended: ${failure.code} (${cause.javaClass.simpleName})")
        return failure
    }

    private fun rejectProtocol(promise: Promise, code: Int) {
        val info = Arguments.createMap()
        info.putInt("jsonRpcErrorCode", code)
        promise.reject("JSON_RPC_ERROR", "Wallet rejected the request.", info)
    }

    private fun cancelled() = Failure("ERROR_ASSOCIATION_CANCELLED", "Wallet approval cancelled.")

    private fun expired(attempt: Attempt) = if (attempt.expiresAtMs == null) {
        Failure("ERROR_SESSION_TIMEOUT", "Wallet approval timed out.")
    } else {
        Failure("ERROR_APPROVAL_EXPIRED", "Review expired. Open it again.")
    }
}
