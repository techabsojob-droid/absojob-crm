package com.absojob.calls

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CallLog
import org.json.JSONArray
import org.json.JSONObject

/** Reads new calls from the phone's call log and sends them to the CRM in batches. */
object CallSync {
    private const val BATCH = 300

    class Result(val sent: Int, val candidates: Int, val outside: Int, val review: Int)

    fun hasPermission(ctx: Context) = ctx.checkSelfPermission(Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED

    /** Throws on network / server errors; ApiError 401 means the phone was disconnected in the CRM. */
    fun run(ctx: Context): Result {
        val store = Store(ctx)
        val token = store.token ?: throw IllegalStateException("Not connected")
        if (!hasPermission(ctx)) throw SecurityException("Allow Call logs for AbsoJob Calls in Settings")
        // The CRM says up to when it already has calls from this phone
        val status = Api.request(store.server, "/api/phone/calls", "GET", token, null)
        store.userName = status.optJSONObject("user")?.optString("name") ?: store.userName
        var since = maxOf(store.since, Api.millis(status.optString("since")))
        // Only calls made after connecting: never the phone's older history
        if (since == 0L) { since = System.currentTimeMillis(); store.since = since }
        val places = HashMap<String, String?>()
        var fix: android.location.Location? = null
        var fixTried = false

        var sent = 0; var cand = 0; var outside = 0; var review = 0
        while (true) {
            val batch = read(ctx, since)
            if (batch.length() == 0) break
            // Location only when there are calls to send (and only once per sync), to save battery
            if (!fixTried) { fixTried = true; fix = Loc.current(ctx) }
            for (i in 0 until batch.length()) {
                val call = batch.getJSONObject(i)
                Loc.forCall(ctx, fix, call.getLong("date") + call.getLong("duration") * 1000, places)?.let { call.put("location", it) }
            }
            val r = Api.request(store.server, "/api/phone/calls", "POST", token, JSONObject().put("calls", batch))
            sent += batch.length()
            cand += r.optInt("candidates"); outside += r.optInt("outside"); review += r.optInt("review")
            since = batch.getJSONObject(batch.length() - 1).getLong("date")
            store.since = since
            store.addRecent(batch, r.optJSONArray("results"))
            if (batch.length() < BATCH) break
        }
        store.lastSync = System.currentTimeMillis()
        store.lastResult = if (sent == 0) "No new calls" else "$sent calls sent · $cand logged on candidates · $outside outside · $review to check in the CRM"
        return Result(sent, cand, outside, review)
    }

    private fun read(ctx: Context, since: Long): JSONArray {
        val out = JSONArray()
        val cols = arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME, CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION)
        ctx.contentResolver.query(
            CallLog.Calls.CONTENT_URI, cols, "${CallLog.Calls.DATE} > ?", arrayOf(since.toString()), "${CallLog.Calls.DATE} ASC"
        )?.use { c ->
            while (c.moveToNext() && out.length() < BATCH) {
                val type = c.getInt(2)
                // Incoming, outgoing, missed, declined only (no voicemail / blocked)
                if (type !in listOf(CallLog.Calls.INCOMING_TYPE, CallLog.Calls.OUTGOING_TYPE, CallLog.Calls.MISSED_TYPE, CallLog.Calls.REJECTED_TYPE)) continue
                val number = c.getString(0) ?: continue
                out.put(JSONObject()
                    .put("number", number)
                    .put("name", c.getString(1) ?: JSONObject.NULL)
                    .put("type", type)
                    .put("date", c.getLong(3))
                    .put("duration", c.getLong(4)))
            }
        }
        return out
    }
}
