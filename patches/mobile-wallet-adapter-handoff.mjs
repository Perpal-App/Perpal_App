// Applied after the version-pinned compatibility patch, including on an already patched install.
export function patchWalletHandoff(source, replace) {
  source = replace(source, 'import android.os.Build\n', 'import android.os.Build\nimport android.os.SystemClock\n');
  source = replace(source, '        private const val ASSOCIATION_TIMEOUT_MS = 10000', `        // Match the client's local retry window, including wallet selection and cold start.
        private const val ASSOCIATION_TIMEOUT_MS = 30000
        private const val TEARDOWN_TIMEOUT_MS = 2000`);
  source = replace(source, `        launch {
            mutex.lock()
            Log.d(TAG, "startSession")`, `        val startedAt = SystemClock.elapsedRealtime()
        Log.d(TAG, "Wallet handoff requested")
        launch {
            if (!mutex.tryLock()) {
                Log.d(TAG, "Wallet handoff already in progress")
                promise.reject("ERROR_SESSION_BUSY", "Wallet approval in progress.")
                return@launch
            }
            Log.d(TAG, "startSession")`);
  source = replace(source, `                    caller = WeakReference(activity)
                }
                val client = localAssociation.start()
                    .get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)`, `                    caller = WeakReference(activity)
                }
                Log.d(TAG, "Wallet activity requested after \$\{SystemClock.elapsedRealtime() - startedAt}ms")
                val client = localAssociation.start()
                    .get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
                Log.d(TAG, "Wallet session established after \$\{SystemClock.elapsedRealtime() - startedAt}ms")`);
  source = replace(source, '        if (state == null) {\n            promise.reject("ERROR_SESSION_CLOSED", "Wallet connection closed.")',
    '        if (state == null || synchronized(state) { state.closing != null }) {\n            promise.reject("ERROR_SESSION_CLOSED", "Wallet connection closed.")');
  return replace(source, `        try {
            association.close().get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
        } catch (error: Exception) {
            Log.w(TAG, "Wallet association teardown failed: \$\{error.javaClass.simpleName}")
        } finally {
            finishAssociationActivity(caller)
        }`, `        val startedAt = SystemClock.elapsedRealtime()
        try {
            association.close().get(TEARDOWN_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
        } catch (error: Exception) {
            Log.w(TAG, "Wallet association teardown failed: \$\{error.javaClass.simpleName}")
        } finally {
            finishAssociationActivity(caller)
            Log.d(TAG, "Wallet teardown finished after \$\{SystemClock.elapsedRealtime() - startedAt}ms")
        }`);
}
