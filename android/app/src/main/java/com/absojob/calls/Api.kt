package com.absojob.calls

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class ApiError(val status: Int, message: String) : IOException(message)

/** Talks to the CRM: /api/phone/pair and /api/phone/calls. Call from a background thread. */
object Api {
    fun request(server: String, path: String, method: String, token: String?, body: JSONObject?): JSONObject {
        val c = URL(server.trimEnd('/') + path).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = 15_000
            c.readTimeout = 30_000
            c.setRequestProperty("Accept", "application/json")
            if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = c.responseCode
            val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            val json = try { JSONObject(text) } catch (e: Exception) { JSONObject() }
            if (code !in 200..299) throw ApiError(code, json.optString("error").ifBlank { "The CRM answered with error $code" })
            return json
        } finally {
            c.disconnect()
        }
    }

    /** ISO time from the CRM → ms (0 if missing). */
    fun millis(iso: String?): Long = try {
        if (iso.isNullOrBlank() || iso == "null") 0L else java.time.Instant.parse(iso).toEpochMilli()
    } catch (e: Exception) { 0L }
}
