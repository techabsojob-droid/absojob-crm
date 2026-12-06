package com.absojob.calls

import android.content.Context
import android.provider.CallLog
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * Sends new calls without the app being opened:
 *  - right after each call: a job that wakes up when the phone's call log changes (then waits for the next change)
 *  - every 15 minutes as a safety net, whenever there is internet
 * Android keeps both scheduled across restarts.
 */
class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val store = Store(applicationContext)
        if (!store.paired) return@withContext Result.success()
        if (tags.contains(TAG_WATCH)) {
            // After a call: send it, then wait for the next call. Failures are left to the 15-minute job.
            try { CallSync.run(applicationContext) } catch (e: ApiError) {
                if (e.status == 401) { cancel(applicationContext); store.clear(); store.lastResult = "Disconnected in the CRM. Connect again."; return@withContext Result.success() }
                store.lastResult = e.message
            } catch (e: Exception) { store.lastResult = e.message ?: "Couldn't reach the CRM. Will try again." }
            watchNextCall(applicationContext, ExistingWorkPolicy.APPEND_OR_REPLACE)
            return@withContext Result.success()
        }
        try {
            CallSync.run(applicationContext)
            Result.success()
        } catch (e: ApiError) {
            if (e.status == 401) { cancel(applicationContext); store.clear(); store.lastResult = "Disconnected in the CRM. Connect again."; Result.failure() }
            else { store.lastResult = e.message; Result.retry() }
        } catch (e: SecurityException) {
            store.lastResult = e.message; Result.failure()
        } catch (e: Exception) {
            store.lastResult = "Couldn't reach the CRM. Will try again."; Result.retry()
        }
    }

    companion object {
        private const val PERIODIC = "absojob-call-sync"
        private const val WATCH = "absojob-call-watch"
        private const val TAG_WATCH = "watch"
        private fun online() = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED)

        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).setConstraints(online().build()).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.UPDATE, req)
            watchNextCall(ctx, ExistingWorkPolicy.KEEP)
        }

        /** Runs once the call log changes (a call ended), a few seconds later so the entry is complete. */
        fun watchNextCall(ctx: Context, policy: ExistingWorkPolicy) {
            val c = online()
                .addContentUriTrigger(CallLog.Calls.CONTENT_URI, true)
                .setTriggerContentUpdateDelay(5, TimeUnit.SECONDS)
                .setTriggerContentMaxDelay(60, TimeUnit.SECONDS)
                .build()
            val req = OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(c).addTag(TAG_WATCH).build()
            WorkManager.getInstance(ctx).enqueueUniqueWork(WATCH, policy, req)
        }

        fun cancel(ctx: Context) {
            WorkManager.getInstance(ctx).cancelUniqueWork(PERIODIC)
            WorkManager.getInstance(ctx).cancelUniqueWork(WATCH)
        }
    }
}
