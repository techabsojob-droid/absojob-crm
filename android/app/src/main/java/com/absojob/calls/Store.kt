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

    /** Remembers the calls just sent with what the CRM did with each ("results": date + number + result). */
    fun addRecent(batch: JSONArray, results: JSONArray?) {
        val res = HashMap<String, String>()
        if (results != null) for (i in 0 until results.length()) results.optJSONObject(i)?.let {
            res["${it.optLong("date")}:${it.optString("number").filter { ch -> ch.isDigit() }.takeLast(10)}"] = it.optString("result")
        }
        val sent = (0 until batch.length()).map { batch.getJSONObject(it) }.reversed().map { o ->
            val key = "${o.optLong("date")}:${o.optString("number").filter { it.isDigit() }.takeLast(10)}"
            JSONObject().put("number", o.optString("number")).put("name", o.opt("name")).put("type", o.optInt("type"))
                .put("date", o.optLong("date")).put("duration", o.optLong("duration"))
                .put("place", o.optJSONObject("location")?.optString("place")?.ifBlank { null } ?: if (o.has("location")) "Location saved" else JSONObject.NULL)
                .put("result", res[key] ?: if (results == null) JSONObject.NULL else "NOT_SENT")
        }
        val keep = JSONArray()
        (sent + recent).distinctBy { "${it.optString("number")}:${it.optLong("date")}" }.take(RECENT_MAX).forEach { keep.put(it) }
        p.edit().putString("recent", keep.toString()).apply()
    }

    val paired get() = !token.isNullOrBlank()

    fun clear() = p.edit().remove("token").remove("user").remove("since").remove("lastSync").remove("lastResult").remove("recent").apply()
}
