package expo.modules.callservice

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Shows "Call with …" while a call is on. Android takes the microphone and the
 * camera away from an app that is not in front, unless such a service runs.
 */
class CallForegroundService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val name = intent?.getStringExtra("name") ?: ""
    val video = intent?.getBooleanExtra("video", false) ?: false

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL, "Ongoing calls", NotificationManager.IMPORTANCE_LOW)
      getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_phone_call)
      .setContentTitle(if (video) "Video call" else "Voice call")
      .setContentText(name)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setOngoing(true)
      .setContentIntent(open)
      .build()

    var type = 0
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      if (granted(Manifest.permission.RECORD_AUDIO)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
      if (video && granted(Manifest.permission.CAMERA)) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
    }
    try {
      ServiceCompat.startForeground(this, ID, notification, type)
    } catch (e: Exception) {
      // Not allowed right now: the call goes on as long as the app is in front.
      stopSelf()
    }
    return START_NOT_STICKY
  }

  private fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

  companion object {
    private const val CHANNEL = "ongoing-calls"
    private const val ID = 4201
  }
}
