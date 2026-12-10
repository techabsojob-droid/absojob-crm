package com.absojob.calls

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

private const val RECENT_MAX = 15

/** What the app remembers: the CRM address, this phone's token and the sync state. Private to the app. */
class Store(context: Context) {
    private val p = context.getSharedPreferences("absojob_calls", Context.MODE_PRIVATE)

    var server: String
        get() = p.getString("server", null) ?: BuildConfig.DEFAULT_SERVER
        set(v) = p.edit().putString("server", v.trim().trimEnd('/')).apply()
    var token: String?
        get() = p.getString("token", null)
        set(v) = p.edit().putString("token", v).apply()
    var userName: String?
        get() = p.getString("user", null)
        set(v) = p.edit().putString("user", v).apply()
    /** Newest call the CRM has (ms); only newer calls are sent. */
    var since: Long
        get() = p.getLong("since", 0L)
        set(v) = p.edit().putLong("since", v).apply()
    var lastSync: Long
        get() = p.getLong("lastSync", 0L)
        set(v) = p.edit().putLong("lastSync", v).apply()
    var lastResult: String?
        get() = p.getString("lastResult", null)
        set(v) = p.edit().putString("lastResult", v).apply()

    /** Send where the phone was with each call (needs the location permission too). */
    var shareLocation: Boolean
        get() = p.getBoolean("shareLocation", true)
        set(v) = p.edit().putBoolean("shareLocation", v).apply()

    /** The last few calls sent, newest first, to show on the screen (kept only on this phone). */
    val recent: List<JSONObject>
        get() = try { JSONArray(p.getString("recent", "[]")).let { a -> (0 until a.length()).map { a.getJSONObject(it) } } } catch (e: Exception) { emptyList() }

    fun addRecent(batch: JSONArray) {
        val all = (0 until batch.length()).map { batch.getJSONObject(it) }.reversed() + recent
        val keep = JSONArray()
        all.distinctBy { "${it.optString("number")}:${it.optLong("date")}" }.take(RECENT_MAX).forEach { o ->
            keep.put(JSONObject().put("number", o.optString("number")).put("name", o.opt("name")).put("type", o.optInt("type"))
                .put("date", o.optLong("date")).put("duration", o.optLong("duration"))
                .put("place", o.optJSONObject("location")?.optString("place")?.ifBlank { null } ?: if (o.has("location")) "Location saved" else JSONObject.NULL))
        }
        p.edit().putString("recent", keep.toString()).apply()
    }

    val paired get() = !token.isNullOrBlank()

    fun clear() = p.edit().remove("token").remove("user").remove("since").remove("lastSync").remove("lastResult").remove("recent").apply()
}
