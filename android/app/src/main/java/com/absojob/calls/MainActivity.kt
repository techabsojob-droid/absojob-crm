package com.absojob.calls

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.CallLog
import android.provider.Settings
import android.text.InputType
import android.text.format.DateUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * One screen, built in code (no layout files).
 *  Not connected: CRM address + the 6-digit code from the CRM (Calls → Connect phone).
 *  Connected: status, a checklist of what the app needs (call log, location, background),
 *  "Sync now", the last calls sent, and Disconnect.
 * Only calls made after connecting are ever sent.
 */
class MainActivity : Activity() {
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private lateinit var store: Store
    private lateinit var root: LinearLayout
    private var syncing = false

    // Colours (AbsoJob navy + green)
    private val navy = Color.rgb(23, 37, 84)
    private val brand = Color.rgb(37, 99, 235)
    private val green = Color.rgb(21, 128, 61)
    private val greenBg = Color.rgb(220, 252, 231)
    private val amber = Color.rgb(180, 83, 9)
    private val amberBg = Color.rgb(254, 243, 199)
    private val red = Color.rgb(185, 28, 28)
    private val ink = Color.rgb(17, 24, 39)
    private val muted = Color.rgb(107, 114, 128)
    private val line = Color.rgb(229, 231, 235)
    private val pageBg = Color.rgb(243, 244, 246)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        window.statusBarColor = navy
        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, 0, 0, dp(24)) }
        setContentView(ScrollView(this).apply { setBackgroundColor(pageBg); isFillViewport = true; addView(root) })
        if (!CallSync.hasPermission(this)) requestPermissions(arrayOf(Manifest.permission.READ_CALL_LOG), REQ_CALLS)
        render()
    }

    override fun onResume() {
        super.onResume()
        render() // back from settings / background
        if (store.paired && CallSync.hasPermission(this)) syncNow(quiet = true)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        // Android 11+: "Allow all the time" is a separate step after the normal location permission
        if (requestCode == REQ_LOCATION && Loc.hasPermission(this) && !Loc.hasBackground(this)) askBackgroundLocation()
        render()
        if (store.paired && CallSync.hasPermission(this)) syncNow(quiet = true)
    }

    // ─── Screen ─────────────────────────────────────────────

    private fun render() {
        root.removeAllViews()
        root.addView(header())
        val body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(16), dp(16), 0) }
        root.addView(body)
        if (store.paired) renderConnected(body) else renderPairing(body)
    }

    private fun header() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(20), dp(28), dp(20), dp(22))
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(navy, brand))
        addView(text("AbsoJob Calls", 24f, bold = true, color = Color.WHITE))
        addView(text(
            if (store.paired) "Your work calls go to the CRM by themselves" else "Log your calls in the CRM without typing",
            14f, color = Color.argb(220, 255, 255, 255)
        ).apply { setPadding(0, dp(4), 0, 0) })
        if (store.paired) {
            val pill = text(if (syncing) "●  Syncing…" else "●  Connected · ${store.userName ?: "you"}", 13f, bold = true, color = green)
            pill.background = round(greenBg, 99); pill.setPadding(dp(12), dp(6), dp(12), dp(6))
            addView(wrap(pill).apply { setPadding(0, dp(14), 0, 0) })
        }
    }

    private fun renderPairing(body: LinearLayout) {
        if (!CallSync.hasPermission(this)) body.addView(callLogCard())
        val c = card()
        c.addView(text("Connect to the CRM", 18f, bold = true))
        c.addView(steps(listOf(
            "Open the CRM on your computer",
            "Go to Calls → Connect phone → Show my code",
            "Type the 6-digit code below",
        )))
        c.addView(label("CRM address"))
        val server = input(store.server, "https://your-crm.example.com", InputType.TYPE_TEXT_VARIATION_URI)
        c.addView(server)
        c.addView(label("6-digit code"))
        val code = input("", "123456", InputType.TYPE_CLASS_NUMBER).apply { textSize = 28f; letterSpacing = 0.35f; gravity = Gravity.CENTER }
        c.addView(code)
        val status = text("", 14f, color = red).apply { setPadding(0, dp(8), 0, 0) }
        val connect = primary("Connect") {}
        connect.setOnClickListener {
            var url = server.text.toString().trim().trimEnd('/')
            if (url.isNotEmpty() && !url.startsWith("http")) url = "https://$url"
            val digits = code.text.toString().filter { it.isDigit() }
            if (!url.startsWith("https://") && !url.startsWith("http://10.0.2.2") && !url.startsWith("http://localhost")) { status.text = "Type the CRM address, starting with https://"; return@setOnClickListener }
            if (digits.length != 6) { status.text = "The code has 6 digits"; return@setOnClickListener }
            connect.isEnabled = false; connect.text = "Connecting…"; status.setTextColor(muted); status.text = ""
            io.execute {
                try {
                    val r = Api.request(url, "/api/phone/pair", "POST", null, JSONObject().put("code", digits).put("deviceName", deviceName()))
                    store.server = url
                    store.token = r.getString("token")
                    store.userName = r.optJSONObject("user")?.optString("name")
                    // From now on: calls before this moment are never sent
                    store.since = maxOf(Api.millis(r.optString("since")), System.currentTimeMillis())
                    store.lastResult = "Connected. Calls you make from now on will be sent."
                    SyncWorker.schedule(this)
                    main.post {
                        render()
                        if (!Loc.hasPermission(this)) askLocation() else if (!backgroundAllowed()) askBackground()
                    }
                } catch (e: Exception) {
                    main.post { connect.isEnabled = true; connect.text = "Connect"; status.setTextColor(red); status.text = e.message ?: "Couldn't reach the CRM. Check the address and internet." }
                }
            }
        }
        c.addView(space(14))
        c.addView(connect)
        c.addView(status)
        body.addView(c)
        body.addView(privacy())
    }

    private fun renderConnected(body: LinearLayout) {
        // What the app needs, as a checklist: one tap fixes each
        val needs = card()
        needs.addView(text("Setup", 16f, bold = true))
        needs.addView(check("Call log access", "Needed to see your calls", CallSync.hasPermission(this)) {
            if (shouldShowRequestPermissionRationale(Manifest.permission.READ_CALL_LOG)) requestPermissions(arrayOf(Manifest.permission.READ_CALL_LOG), REQ_CALLS) else openAppSettings()
        })
        needs.addView(check("Runs in background", "Calls are sent a few seconds after they end, app closed or not", backgroundAllowed()) { askBackground() })
        val locOk = Loc.hasPermission(this) && Loc.hasBackground(this)
        needs.addView(check("Location with calls", if (!store.shareLocation) "Turned off" else if (Loc.hasPermission(this) && !Loc.hasBackground(this)) "Choose \"Allow all the time\" so it works when the app is closed" else "Where you were when a call ended (for field visits)", !store.shareLocation || locOk, optional = true) {
            if (!Loc.hasPermission(this)) askLocation() else askBackgroundLocation()
        })
        val sw = Switch(this).apply {
            text = "Send location with calls"; textSize = 14f; setTextColor(ink); isChecked = store.shareLocation
            setPadding(0, dp(10), 0, 0)
            setOnCheckedChangeListener { _, on -> store.shareLocation = on; if (on && !Loc.hasPermission(this@MainActivity)) askLocation(); main.post { render() } }
        }
        needs.addView(sw)
        body.addView(needs)

        // Sync
        val s = card()
        val last = if (store.lastSync == 0L) "Not synced yet" else "Last sync " + DateUtils.getRelativeTimeSpanString(store.lastSync, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)
        s.addView(row(text(last, 15f, bold = true), text("Only calls after connecting", 12f, color = muted)))
        store.lastResult?.let { s.addView(text(it, 13f, color = muted).apply { setPadding(0, dp(4), 0, 0) }) }
        s.addView(space(12))
        s.addView(primary(if (syncing) "Syncing…" else "Sync now") { syncNow(quiet = false) }.apply { isEnabled = !syncing })
        body.addView(s)

        // Recent calls sent
        val recent = store.recent
        val r = card()
        r.addView(text("Recently sent", 16f, bold = true))
        if (recent.isEmpty()) {
            r.addView(text("Nothing yet. Make a call, it shows up here and in the CRM by itself.", 13f, color = muted).apply { setPadding(0, dp(6), 0, 0) })
        } else recent.take(10).forEachIndexed { i, o -> if (i > 0) r.addView(divider()); r.addView(callRow(o)) }
        body.addView(r)

        val d = card()
        d.addView(secondary("Disconnect this phone", red) {
            AlertDialog.Builder(this)
                .setTitle("Disconnect?")
                .setMessage("This phone will stop sending calls to the CRM.")
                .setPositiveButton("Disconnect") { _, _ -> SyncWorker.cancel(this); store.clear(); render() }
                .setNegativeButton("Cancel", null).show()
        })
        body.addView(d)
        body.addView(privacy())
        SyncWorker.schedule(this)
    }

    private fun callLogCard() = card().apply {
        addView(text("Allow Call logs", 16f, bold = true, color = amber))
        addView(text("The app needs to read your call log to send work calls to the CRM.", 13f, color = muted).apply { setPadding(0, dp(4), 0, dp(10)) })
        addView(primary("Allow") {
            if (shouldShowRequestPermissionRationale(Manifest.permission.READ_CALL_LOG)) requestPermissions(arrayOf(Manifest.permission.READ_CALL_LOG), REQ_CALLS)
            else if (!CallSync.hasPermission(this@MainActivity)) {
                requestPermissions(arrayOf(Manifest.permission.READ_CALL_LOG), REQ_CALLS)
            }
        })
    }

    private fun callRow(o: JSONObject): View {
        val type = o.optInt("type")
        val (sym, col) = when (type) {
            CallLog.Calls.INCOMING_TYPE -> "↙" to green
            CallLog.Calls.OUTGOING_TYPE -> "↗" to brand
            else -> "✕" to red
        }
        val name = o.optString("name").takeIf { it.isNotBlank() && it != "null" } ?: o.optString("number")
        val secs = o.optLong("duration")
        val len = if (secs > 0) "${secs / 60}m ${secs % 60}s" else if (type == CallLog.Calls.OUTGOING_TYPE) "No answer" else "Missed"
        val whenTxt = DateUtils.getRelativeTimeSpanString(o.optLong("date"), System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)
        val place = o.optString("place").takeIf { it.isNotBlank() && it != "null" }
        // What the CRM did with it
        val (resText, resCol) = when (o.optString("result")) {
            "CANDIDATE" -> "✓ Logged on the candidate in the CRM" to green
            "OUTSIDE" -> "✓ Logged in the CRM (outside contact)" to green
            "TO_UPDATE" -> "New number → CRM: Calls → \"Calls to update\"" to amber
            "SAVED_CONTACT" -> "Skipped: saved in your phone contacts (personal). Change in CRM → Calls → phone settings" to muted
            "COLLEAGUE" -> "Skipped: a colleague's number" to muted
            "BEFORE_CONNECT" -> "Skipped: made before this phone was connected" to muted
            "ALREADY" -> "✓ Already in the CRM" to green
            "NOT_SENT" -> "Not taken by the CRM (number looks invalid)" to red
            else -> null to muted
        }
        val icon = text(sym, 16f, bold = true, color = col).apply {
            gravity = Gravity.CENTER; background = round(Color.argb(28, Color.red(col), Color.green(col), Color.blue(col)), 99)
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply { rightMargin = dp(12) }
        }
        val info = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            addView(text(name, 14f, bold = true))
            addView(text(listOfNotNull("$whenTxt · $len", place?.let { "📍 $it" }).joinToString("\n"), 12f, color = muted))
            if (resText != null) addView(text(resText, 12f, bold = resCol != muted, color = resCol).apply { setPadding(0, dp(2), 0, 0) })
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(10), 0, dp(10))
            addView(icon); addView(info)
        }
    }

    private fun privacy() = text(
        "Sent: number, the name saved on your phone, time, length, direction and (if on) where you were when the call ended. " +
            "Never recordings, messages or your contacts list. Calls from before you connected are never sent.",
        12f, color = muted
    ).apply { setPadding(dp(4), dp(16), dp(4), 0) }

    // ─── Actions ────────────────────────────────────────────

    private fun syncNow(quiet: Boolean) {
        if (syncing) return
        syncing = true
        if (!quiet) render()
        io.execute {
            try {
                CallSync.run(this)
            } catch (e: ApiError) {
                if (e.status == 401) { SyncWorker.cancel(this); store.clear(); syncing = false; main.post { render(); alert(e.message ?: "Disconnected") }; return@execute }
                store.lastResult = e.message
            } catch (e: Exception) {
                store.lastResult = e.message ?: "Couldn't reach the CRM. Check your internet."
            }
            syncing = false
            main.post { render() }
        }
    }

    private fun askLocation() {
        AlertDialog.Builder(this)
            .setTitle("Add location to calls?")
            .setMessage("The CRM will show where you were when each call ended (useful for field and branch visits). You can turn this off any time in the app.")
            .setPositiveButton("Allow") { _, _ -> requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), REQ_LOCATION) }
            .setNegativeButton("Not now") { _, _ -> store.shareLocation = false; render(); if (!backgroundAllowed()) askBackground() }
            .show()
    }

    /** Android 10+: location while the app is closed needs "Allow all the time" (Android 11+: only from Settings). */
    private fun askBackgroundLocation() {
        if (Build.VERSION.SDK_INT < 29 || Loc.hasBackground(this)) return
        AlertDialog.Builder(this)
            .setTitle("Allow all the time")
            .setMessage("Calls are sent while the app is closed. To add the location then, choose \"Allow all the time\" on the next screen.")
            .setPositiveButton("Open") { _, _ ->
                if (Build.VERSION.SDK_INT == 29) requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), REQ_LOCATION + 1)
                else openAppSettings()
            }
            .setNegativeButton("Later", null).show()
    }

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

    private fun openAppSettings() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))

    private fun deviceName(): String {
        val m = Build.MODEL ?: "Android"
        val b = (Build.MANUFACTURER ?: "").replaceFirstChar { it.uppercase() }
        return if (m.startsWith(b, ignoreCase = true)) m else "$b $m".trim()
    }

    // ─── Small view helpers ─────────────────────────────────

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun round(color: Int, radiusDp: Int, stroke: Int? = null) = GradientDrawable().apply {
        setColor(color); cornerRadius = dp(radiusDp).toFloat(); if (stroke != null) setStroke(dp(1), stroke)
    }
    private fun space(h: Int) = View(this).apply { layoutParams = LinearLayout.LayoutParams(1, dp(h)) }
    private fun divider() = View(this).apply { setBackgroundColor(line); layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1) }
    private fun wrap(v: View) = LinearLayout(this).apply { addView(v) }

    private fun text(s: String, size: Float, bold: Boolean = false, color: Int = ink) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color); if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
    }
    private fun label(s: String) = text(s, 13f, bold = true, color = muted).apply { setPadding(0, dp(14), 0, dp(6)) }

    private fun card() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = round(Color.WHITE, 14, line)
        setPadding(dp(16), dp(16), dp(16), dp(16))
        elevation = dp(1).toFloat()
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) }
    }

    private fun input(value: String, hint: String, type: Int) = EditText(this).apply {
        setText(value); this.hint = hint; inputType = type; isSingleLine = true; textSize = 16f; setTextColor(ink)
        background = round(Color.rgb(249, 250, 251), 10, line); setPadding(dp(12), dp(12), dp(12), dp(12))
    }

    private fun button(label: String, fg: Int, bg: Int, stroke: Int?, onClick: () -> Unit) = TextView(this).apply {
        text = label; textSize = 15f; setTextColor(fg); setTypeface(Typeface.DEFAULT, Typeface.BOLD); gravity = Gravity.CENTER
        setPadding(dp(16), dp(14), dp(16), dp(14)); isClickable = true; isFocusable = true
        background = RippleDrawable(ColorStateList.valueOf(Color.argb(40, 0, 0, 0)), round(bg, 12, stroke), null)
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        setOnClickListener { onClick() }
    }
    private fun primary(label: String, onClick: () -> Unit) = button(label, Color.WHITE, brand, null, onClick)
    private fun secondary(label: String, fg: Int, onClick: () -> Unit) = button(label, fg, Color.WHITE, line, onClick)

    private fun row(left: View, right: View) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        left.layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        addView(left); addView(right)
    }

    private fun steps(items: List<String>) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; setPadding(0, dp(8), 0, 0)
        items.forEachIndexed { i, s ->
            val n = text("${i + 1}", 12f, bold = true, color = Color.WHITE).apply {
                gravity = Gravity.CENTER; background = round(navy, 99)
                layoutParams = LinearLayout.LayoutParams(dp(22), dp(22)).apply { rightMargin = dp(10) }
            }
            addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(4), 0, dp(4))
                addView(n); addView(text(s, 14f, color = ink))
            })
        }
    }

    /** A setup line: green tick when done, else an amber "Fix" button. */
    private fun check(title: String, sub: String, ok: Boolean, optional: Boolean = false, fix: () -> Unit): View {
        val mark = text(if (ok) "✓" else "!", 14f, bold = true, color = if (ok) green else amber).apply {
            gravity = Gravity.CENTER; background = round(if (ok) greenBg else amberBg, 99)
            layoutParams = LinearLayout.LayoutParams(dp(26), dp(26)).apply { rightMargin = dp(12) }
        }
        val info = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            addView(text(title + if (optional) "  (optional)" else "", 14f, bold = true))
            addView(text(sub, 12f, color = muted))
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(10), 0, 0)
            addView(mark); addView(info)
            if (!ok) addView(text("Fix", 13f, bold = true, color = brand).apply {
                setPadding(dp(12), dp(6), dp(12), dp(6)); background = round(Color.rgb(239, 246, 255), 99); setOnClickListener { fix() }
            })
        }
    }

    private fun alert(msg: String) = AlertDialog.Builder(this).setMessage(msg).setPositiveButton("OK", null).show()

    override fun onDestroy() {
        io.shutdown()
        super.onDestroy()
    }

    companion object {
        private const val REQ_CALLS = 1
        private const val REQ_LOCATION = 2
    }
}
