package de.local.verbindungsmanager

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Vordergrunddienst, solange Verbindungen offen sind. Ohne ihn kappt Android die Netzverbindungen
 * einer App wenige Sekunden nachdem sie in den Hintergrund geht ("Destroyed live tcp sockets") –
 * schon das Öffnen der Dateiauswahl genügt. Die Benachrichtigung zeigt die Zahl der Verbindungen
 * und führt zurück in die App. Wischt man die App aus der Übersicht, endet der Dienst mit ihr.
 */
class SessionService : Service() {
  companion object {
    const val CHANNEL = "sessions"
    const val ID = 1
    @Volatile var running: SessionService? = null
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    running = this
    val n = intent?.getIntExtra("count", 1) ?: 1
    val notification = build(n)
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(ID, notification)
    }
    return START_NOT_STICKY
  }

  /** Zahl ändern, ohne den Dienst neu zu starten (geht auch aus dem Hintergrund) */
  fun update(n: Int) {
    getSystemService(NotificationManager::class.java).notify(ID, build(n))
  }

  override fun onDestroy() {
    running = null
    super.onDestroy()
  }

  private fun build(n: Int): Notification {
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Offene Verbindungen", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Hält SSH-, RDP- und VNC-Verbindungen offen, während C-Connect im Hintergrund ist"
        setShowBadge(false)
      })
    }
    val open = PendingIntent.getActivity(
      this, 0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_session)
      .setContentTitle(if (n == 1) "1 Verbindung offen" else "$n Verbindungen offen")
      .setContentText("Tippen, um zu C-Connect zurückzukehren")
      .setContentIntent(open)
      .setOngoing(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }
}
