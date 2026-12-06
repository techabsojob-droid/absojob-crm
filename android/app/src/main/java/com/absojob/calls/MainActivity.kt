package com.absojob.calls

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.PowerManager
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import java.util.concurrent.Executors

/**
 * One screen. Not connected: CRM address + the 6-digit code from the CRM (Calls → Connect phone).
 * Connected: who it sends for, the last sync, "Sync now" and "Disconnect".
 */
class MainActivity : Activity() {
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var store: Store
    private lateinit var root: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(24), dp(20), dp(24)) }
        setContentView(ScrollView(this).apply { addView(root) })
        if (!CallSync.hasPermission(this)) requestPermissions(arrayOf(Manifest.permission.READ_CALL_LOG), 1)
        render()
    }

    override fun onResume() {
        super.onResume()
        render() // e.g. back from the background / permission settings
        if (store.paired && CallSync.hasPermission(this)) syncNow(quiet = true)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
        if (store.paired && CallSync.hasPermission(this)) syncNow(quiet = true)
    }

    private fun render() {
        root.removeAllViews()
        root.addView(text("AbsoJob Calls", 24f, bold = true))
        root.addView(text("Sends your call log to the AbsoJob CRM. Calls with candidates get logged by themselves.", 14f, color = Color.DKGRAY).apply { setPadding(0, dp(4), 0, dp(20)) })

        if (!CallSync.hasPermission(this)) {
            root.addView(text("Allow access to Call logs so the app can read your calls.", 15f, color = Color.rgb(160, 80, 0)))
            root.addView(button("Allow Call logs") {
                if (shouldShowRequestPermissionRationale(Manifest.permission.READ_CALL_LOG) || Build.VERSION.SDK_INT < 23) {
                    requestPermissions(arrayOf(Manifest.permission.READ_CALL_LOG), 1)
                } else {
                    // Refused before with "don't ask again": the setting is in App info → Permissions
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                }
            })
            root.addView(space())
        }

        if (store.paired) renderConnected() else renderPairing()
    }

    private fun renderPairing() {
        root.addView(text("Connect to the CRM", 18f, bold = true))
        root.addView(text("In the CRM on your computer open Calls → Connect phone → Show my code.", 14f, color = Color.DKGRAY).apply { setPadding(0, dp(4), 0, dp(12)) })
        root.addView(text("CRM address", 13f, bold = true))
        val server = EditText(this).apply {
            setText(store.server); hint = "https://your-crm.example.com"
            inputType = InputType.TYPE_TEXT_VARIATION_URI; isSingleLine = true
        }
        root.addView(server)
        root.addView(text("6-digit code", 13f, bold = true).apply { setPadding(0, dp(12), 0, 0) })
        val code = EditText(this).apply {
            hint = "123456"; inputType = InputType.TYPE_CLASS_NUMBER; isSingleLine = true
            textSize = 26f; letterSpacing = 0.3f; gravity = Gravity.CENTER
        }
        root.addView(code)
        val status = text("", 14f, color = Color.rgb(180, 30, 30))
        val connect = button("Connect") {}
        connect.setOnClickListener {
            var url = server.text.toString().trim().trimEnd('/')
            if (url.isNotEmpty() && !url.startsWith("http")) url = "https://$url"
            val c = code.text.toString().filter { it.isDigit() }
            if (!url.startsWith("https://") && !url.startsWith("http://10.0.2.2") && !url.startsWith("http://localhost")) { status.text = "Type the CRM address, starting with https://"; return@setOnClickListener }
            if (c.length != 6) { status.text = "The code has 6 digits"; return@setOnClickListener }
            connect.isEnabled = false; status.setTextColor(Color.DKGRAY); status.text = "Connecting…"
            io.execute {
                try {
                    val r = Api.request(url, "/api/phone/pair", "POST", null, JSONObject().put("code", c).put("deviceName", deviceName()))
                    store.server = url
                    store.token = r.getString("token")
                    store.userName = r.optJSONObject("user")?.optString("name")
                    store.since = Api.millis(r.optString("since"))
                    SyncWorker.schedule(this)
                    main.post { render(); if (CallSync.hasPermission(this)) syncNow(quiet = false); if (!backgroundAllowed()) askBackground() }
                } catch (e: Exception) {
                    main.post { connect.isEnabled = true; status.setTextColor(Color.rgb(180, 30, 30)); status.text = e.message ?: "Couldn't reach the CRM. Check the address and internet." }
                }
            }
        }
        root.addView(connect)
        root.addView(status)
    }

    private fun renderConnected() {
        root.addView(text("Connected", 18f, bold = true, color = Color.rgb(20, 120, 60)))
        root.addView(text("Sending calls for ${store.userName ?: "you"}\n${store.server}", 14f, color = Color.DKGRAY).apply { setPadding(0, dp(4), 0, dp(12)) })
        val last = if (store.lastSync == 0L) "Not synced yet" else "Last sync: " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(store.lastSync))
        root.addView(text(last, 14f))
        store.lastResult?.let { root.addView(text(it, 14f, color = Color.DKGRAY)) }
        if (!backgroundAllowed()) {
            root.addView(text("Allow background so calls are sent by themselves even when the app is closed.", 14f, color = Color.rgb(160, 80, 0)).apply { setPadding(0, dp(12), 0, 0) })
            root.addView(button("Allow background") { askBackground() })
        } else {
            root.addView(text("Automatic: each call is sent by itself a few seconds after it ends. You don't need to open this app.", 13f, color = Color.rgb(20, 120, 60)).apply { setPadding(0, dp(8), 0, dp(8)) })
        }
        root.addView(button("Sync now") { syncNow(quiet = false) })
        root.addView(space())
        root.addView(button("Disconnect this phone", secondary = true) {
            AlertDialog.Builder(this)
                .setMessage("Stop sending calls to the CRM from this phone?")
                .setPositiveButton("Disconnect") { _, _ -> SyncWorker.cancel(this); store.clear(); render() }
                .setNegativeButton("Cancel", null).show()
        })
        root.addView(text("Only call details are sent: number, name saved on the phone, time, length and direction. No recordings, messages or contacts.", 12f, color = Color.GRAY).apply { setPadding(0, dp(24), 0, 0) })
        SyncWorker.schedule(this)
    }

    private fun syncNow(quiet: Boolean) {
        if (!quiet) { store.lastResult = "Syncing…"; render() }
        io.execute {
            try {
                CallSync.run(this)
            } catch (e: ApiError) {
                if (e.status == 401) { SyncWorker.cancel(this); store.clear(); store.lastResult = null; main.post { render(); alert(e.message ?: "Disconnected") }; return@execute }
                store.lastResult = e.message
            } catch (e: Exception) {
                store.lastResult = e.message ?: "Couldn't reach the CRM. Check your internet."
            }
            main.post { render() }
        }
    }

    /** Phone makers stop apps in the background to save battery; this asks to leave the app alone. */
    private fun backgroundAllowed(): Boolean =
        Build.VERSION.SDK_INT < 23 || (getSystemService(POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(packageName)

    private fun askBackground() {
        if (Build.VERSION.SDK_INT < 23) return
        try {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    private fun deviceName(): String {
        val m = Build.MODEL ?: "Android"
        val b = (Build.MANUFACTURER ?: "").replaceFirstChar { it.uppercase() }
        return if (m.startsWith(b, ignoreCase = true)) m else "$b $m".trim()
    }

    private fun alert(msg: String) = AlertDialog.Builder(this).setMessage(msg).setPositiveButton("OK", null).show()
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun space() = View(this).apply { minimumHeight = dp(12) }
    private fun text(s: String, size: Float, bold: Boolean = false, color: Int = Color.BLACK) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color); if (bold) setTypeface(typeface, Typeface.BOLD)
    }
    private fun button(label: String, secondary: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        text = label; isAllCaps = false
        if (secondary) setTextColor(Color.rgb(180, 30, 30))
        setOnClickListener { onClick() }
    }

    override fun onDestroy() {
        io.shutdown()
        super.onDestroy()
    }
}
