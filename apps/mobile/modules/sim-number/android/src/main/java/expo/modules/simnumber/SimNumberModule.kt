package expo.modules.simnumber

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.telephony.TelephonyManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Local Expo module used by OTPmethod to confirm that the number the user
 * typed belongs to a SIM in THIS phone.
 *
 * Returns:
 *   phoneNumber    line1Number (may be null — carriers often do not store it)
 *   simState       TelephonyManager.SIM_STATE_* (5 = READY)
 *   carrierName    SIM operator name ("" when there is no SIM)
 *   hasReadState   READ_PHONE_STATE granted
 *   hasReadNumbers READ_PHONE_NUMBERS granted
 *
 * Reading line1Number is deprecated on Android but still the only API that
 * exposes the MSISDN. If it is null the JS layer blocks and asks the user to
 * continue on the phone that owns the number (product decision).
 */
class SimNumberModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SimNumber")

    Function("getSimInfo") {
      val context = appContext.reactContext
        ?: return@Function mapOf(
          "phoneNumber" to null,
          "simState" to TelephonyManager.SIM_STATE_UNKNOWN,
          "carrierName" to "",
          "hasReadNumbers" to false,
          "hasReadState" to false,
        )

      val hasReadState =
        context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) ==
          PackageManager.PERMISSION_GRANTED
      val hasReadNumbers =
        context.checkSelfPermission(Manifest.permission.READ_PHONE_NUMBERS) ==
          PackageManager.PERMISSION_GRANTED

      val telephony =
        context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager

      @Suppress("DEPRECATION")
      val phoneNumber =
        if (hasReadState || hasReadNumbers) telephony?.line1Number else null

      mapOf(
        "phoneNumber" to phoneNumber,
        "simState" to (telephony?.simState ?: TelephonyManager.SIM_STATE_UNKNOWN),
        "carrierName" to (telephony?.simOperatorName ?: ""),
        "hasReadNumbers" to hasReadNumbers,
        "hasReadState" to hasReadState,
      )
    }
  }
}
