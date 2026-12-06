package com.absojob.calls

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/** Sends new calls every 15 minutes (Android's shortest repeat) whenever there is internet. */
class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val store = Store(applicationContext)
        if (!store.paired) return@withContext Result.success()
        try {
            CallSync.run(applicationContext)
            Result.success()
        } catch (e: ApiError) {
            if (e.status == 401) { store.clear(); store.lastResult = "Disconnected in the CRM. Connect again."; Result.failure() }
            else { store.lastResult = e.message; Result.retry() }
        } catch (e: SecurityException) {
            store.lastResult = e.message; Result.failure()
        } catch (e: Exception) {
            store.lastResult = "Couldn't reach the CRM. Will try again."; Result.retry()
        }
    }

    companion object {
        private const val NAME = "absojob-call-sync"
        fun schedule(ctx: Context) {
            val req = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, req)
        }
        fun cancel(ctx: Context) = WorkManager.getInstance(ctx).cancelUniqueWork(NAME)
    }
}
