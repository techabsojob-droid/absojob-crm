package com.absojob.calls

import android.content.Context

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

    val paired get() = !token.isNullOrBlank()

    fun clear() = p.edit().remove("token").remove("user").remove("since").remove("lastSync").remove("lastResult").apply()
}
