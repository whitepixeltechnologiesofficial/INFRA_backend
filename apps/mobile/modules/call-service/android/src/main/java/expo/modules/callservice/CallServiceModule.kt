package expo.modules.callservice

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CallServiceModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("CallService")

    Function("start") { name: String, video: Boolean ->
      val intent = Intent(context, CallForegroundService::class.java)
        .putExtra("name", name)
        .putExtra("video", video)
      ContextCompat.startForegroundService(context, intent)
    }

    Function("stop") {
      context.stopService(Intent(context, CallForegroundService::class.java))
      Unit
    }

    OnDestroy {
      appContext.reactContext?.let { it.stopService(Intent(it, CallForegroundService::class.java)) }
    }
  }
}
