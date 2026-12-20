package com.kaoyan28.byok

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

class KeepAliveService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                val notifyDone = intent.getBooleanExtra(EXTRA_NOTIFY_DONE, false)
                isServiceRunning = false
                releaseWakeLock()
                stopForegroundCompat()
                if (notifyDone) {
                    postDoneNotification()
                }
                stopSelf()
                return START_NOT_STICKY
            }

            else -> {
                val status = intent?.getStringExtra(EXTRA_STATUS)
                    ?.takeIf { it.isNotBlank() }
                    ?: "AI 正在后台演算推导中…"
                isServiceRunning = true
                acquireWakeLock()
                val notif = buildRunningNotification(status)
                val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                } else {
                    0
                }
                ServiceCompat.startForeground(this, NOTIF_ID_RUNNING, notif, fgsType)
                return START_NOT_STICKY
            }
        }
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        isServiceRunning = false
        releaseWakeLock()
        stopForegroundCompat()
        stopSelf()
    }

    override fun onDestroy() {
        isServiceRunning = false
        releaseWakeLock()
        super.onDestroy()
    }

    private fun stopForegroundCompat() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        val lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "KaoyanByok::StreamWakeLock")
        lock.setReferenceCounted(false)
        lock.acquire(10 * 60 * 1000L)
        wakeLock = lock
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
            // ignore
        } finally {
            wakeLock = null
        }
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        val runningChannel = NotificationChannel(
            CHANNEL_RUNNING,
            "后台演算保活",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "在切出应用或锁屏期间保持 AI 推理流式连接不断流"
            setShowBadge(false)
        }

        val doneChannel = NotificationChannel(
            CHANNEL_DONE,
            "解答完成提醒",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "后台推理完成后提醒返回考研工作台查看结果"
        }

        nm.createNotificationChannel(runningChannel)
        nm.createNotificationChannel(doneChannel)
    }

    private fun mainPendingIntent(): PendingIntent {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
    }

    private fun buildRunningNotification(status: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_RUNNING)
            .setSmallIcon(R.drawable.ic_stat_kaoyan)
            .setContentTitle("考研工作台运行中")
            .setContentText(status)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(mainPendingIntent())
            .build()
    }

    private fun postDoneNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val notif = NotificationCompat.Builder(this, CHANNEL_DONE)
            .setSmallIcon(R.drawable.ic_stat_kaoyan)
            .setContentTitle("考研工作台")
            .setContentText("AI 解答已生成，点击返回查看")
            .setAutoCancel(true)
            .setContentIntent(mainPendingIntent())
            .build()
        nm.notify(NOTIF_ID_DONE, notif)
    }

    companion object {
        private const val CHANNEL_RUNNING = "kaoyan_byok_keepalive"
        private const val CHANNEL_DONE = "kaoyan_byok_done"
        private const val NOTIF_ID_RUNNING = 2001
        private const val NOTIF_ID_DONE = 2002

        const val ACTION_START = "com.kaoyan28.byok.action.KEEPALIVE_START"
        const val ACTION_STOP = "com.kaoyan28.byok.action.KEEPALIVE_STOP"
        const val EXTRA_STATUS = "extra_status"
        const val EXTRA_NOTIFY_DONE = "extra_notify_done"

        @Volatile
        private var isServiceRunning: Boolean = false

        fun start(context: Context, status: String) {
            val intent = Intent(context, KeepAliveService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_STATUS, status)
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
                // Ignore if OS rejects background FGS start
            }
        }

        fun stop(context: Context, notifyDone: Boolean) {
            if (!isServiceRunning && !notifyDone) return
            val intent = Intent(context, KeepAliveService::class.java).apply {
                action = ACTION_STOP
                putExtra(EXTRA_NOTIFY_DONE, notifyDone)
            }
            try {
                context.startService(intent)
            } catch (_: Exception) {
                // Ignore if app is backgrounded and service is already stopped
            }
        }
    }
}
