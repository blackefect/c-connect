package de.local.verbindungsmanager

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class SessionArgs {
  var count: Int = 0
}

/** Brücke für den Rust-Befehl mobile_sessions: Vordergrunddienst je nach Zahl offener Verbindungen */
@TauriPlugin
class SessionPlugin(private val activity: Activity) : Plugin(activity) {
  private var asked = false

  @Command
  fun update(invoke: Invoke) {
    val n = invoke.parseArgs(SessionArgs::class.java).count
    val ctx = activity.applicationContext
    try {
      val svc = SessionService.running
      when {
        n <= 0 -> ctx.stopService(Intent(ctx, SessionService::class.java))
        svc != null -> svc.update(n)
        else -> {
          // Benachrichtigungen (ab Android 13 nachzufragen): ohne sie läuft der Dienst trotzdem,
          // nur die Anzeige fehlt
          if (Build.VERSION.SDK_INT >= 33 && !asked &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            asked = true
            ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 41)
          }
          ContextCompat.startForegroundService(ctx, Intent(ctx, SessionService::class.java).putExtra("count", n))
        }
      }
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: e.toString())
    }
  }
}
