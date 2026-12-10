package com.absojob.calls

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Where the phone is, to attach to calls that just ended. Uses Android's own location (no Google
 * services needed). A call gets a location only if the fix is close in time to when the call ended,
 * so calls sent late (phone was offline) don't get a wrong place.
 */
object Loc {
    private const val FRESH_MS = 10 * 60_000L

    fun hasPermission(ctx: Context) =
        ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Android 10+: without "Allow all the time" the app gets no location while closed. */
    fun hasBackground(ctx: Context) = Build.VERSION.SDK_INT < 29 ||
        ctx.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun enabled(ctx: Context) = Store(ctx).shareLocation && hasPermission(ctx)

    /** The newest fix Android has, refreshed (up to ~8 s) when the old one is stale. Null if none / not allowed. */
    @SuppressLint("MissingPermission")
    fun current(ctx: Context): Location? {
        if (!enabled(ctx)) return null
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)
        var best: Location? = null
        for (p in providers) {
            val l = try { lm.getLastKnownLocation(p) } catch (e: Exception) { null } ?: continue
            if (best == null || l.time > best.time) best = l
        }
        if ((best == null || System.currentTimeMillis() - best.time > 2 * 60_000L) && Build.VERSION.SDK_INT >= 30) {
            val p = when {
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
                lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
                else -> null
            }
            if (p != null) {
                val latch = CountDownLatch(1)
                var fresh: Location? = null
                val cancel = CancellationSignal()
                try {
                    lm.getCurrentLocation(p, cancel, ctx.mainExecutor) { l -> fresh = l; latch.countDown() }
                    if (!latch.await(8, TimeUnit.SECONDS)) cancel.cancel()
                } catch (e: Exception) { /* keep the last known one */ }
                if (fresh != null) best = fresh
            }
        }
        return best
    }

    /** The location as JSON for a call that ended at [endedAt], or null if the fix is from another time. */
    fun forCall(ctx: Context, fix: Location?, endedAt: Long, cache: MutableMap<String, String?>): JSONObject? {
        if (fix == null) return null
        val now = System.currentTimeMillis()
        val fixNearCall = kotlin.math.abs(fix.time - endedAt) <= FRESH_MS
        val justEnded = now - endedAt <= FRESH_MS && now - fix.time <= FRESH_MS
        if (!fixNearCall && !justEnded) return null
        val o = JSONObject().put("lat", fix.latitude).put("lng", fix.longitude)
        if (fix.hasAccuracy()) o.put("accuracy", fix.accuracy.toDouble())
        val key = "%.3f,%.3f".format(Locale.US, fix.latitude, fix.longitude)
        val place = cache.getOrPut(key) { placeName(ctx, fix) }
        if (place != null) o.put("place", place)
        return o
    }

    /** "Andheri East, Mumbai" from Android's geocoder (needs internet); null if it can't tell. */
    @Suppress("DEPRECATION")
    private fun placeName(ctx: Context, l: Location): String? = try {
        if (!Geocoder.isPresent()) null else {
            val a = Geocoder(ctx, Locale("en", "IN")).getFromLocation(l.latitude, l.longitude, 1)?.firstOrNull()
            listOfNotNull(a?.subLocality, a?.locality ?: a?.subAdminArea).distinct().joinToString(", ").ifBlank { null }
        }
    } catch (e: Exception) { null }
}
