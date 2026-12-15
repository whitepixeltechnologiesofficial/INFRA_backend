package expo.modules.simnumber

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Local Expo module used by OTPmethod to confirm that the number the user
 * typed belongs to a SIM in THIS phone.
 *
 * Returns:
 *   phoneNumber     first readable line1Number (kept for compatibility)
 *   phoneNumbers    every readable line1Number across active SIMs
 *   simState        state of the first SIM slot
 *   simStates       state of every SIM slot
 *   simPresent      true when a SIM looks inserted (or when we cannot tell)
 *   simCount        number of active subscriptions
 *   carrierName     SIM operator name
 *   hasReadState    READ_PHONE_STATE granted
 *   hasReadNumbers  READ_PHONE_NUMBERS granted
 *
 * Reading the number is deprecated on Android and carriers often do not
 * store the MSISDN. The JS layer fails closed when the SIM is present but no
 * number can be read, and offers reverse SMS instead of letting the login
 * through. It only allows a readable match, and blocks a readable mismatch.
 *
 * Android 13 (API 33) added SubscriptionManager.getPhoneNumber(subId), which
 * is tried before the deprecated line1Number because it is more likely to be
 * populated by carriers that provision the MSISDN.
 */
class SimNumberModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SimNumber")

    Function("getSimInfo") {
      val context = appContext.reactContext ?: return@Function unknownInfo()

      val hasReadState =
        context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) ==
          PackageManager.PERMISSION_GRANTED
      val hasReadNumbers =
        context.checkSelfPermission(Manifest.permission.READ_PHONE_NUMBERS) ==
          PackageManager.PERMISSION_GRANTED

      val telephony =
        context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
      val subscriptions =
        context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager

      val activeSubs = try {
        if (hasReadState) subscriptions?.activeSubscriptionInfoList.orEmpty() else emptyList()
      } catch (_: SecurityException) {
        emptyList()
      } catch (_: Exception) {
        emptyList()
      }

      val numbers = mutableListOf<String>()
      val simStates = mutableListOf<Int>()

      // Prefer per-subscription readers: dual-SIM phones expose one number per
      // active subscription, and the default TelephonyManager can point at the
      // wrong one.
      for (sub in activeSubs) {
        val perSub = try {
          telephony?.createForSubscriptionId(sub.subscriptionId)
        } catch (_: Exception) {
          null
        }

        if (hasReadNumbers || hasReadState) {
          // API 33+: SubscriptionManager has an explicit per-subscription
          // number API; it is more likely to be populated than line1Number.
          if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            try {
              subscriptions
                ?.getPhoneNumber(sub.subscriptionId)
                ?.trim()
                ?.takeIf { it.isNotEmpty() }
                ?.let(numbers::add)
            } catch (_: SecurityException) {
              // Fall through to line1Number.
            } catch (_: Exception) {
              // Some OEMs throw on this call even with permission.
            }
          }

          @Suppress("DEPRECATION")
          perSub?.line1Number?.trim()?.takeIf { it.isNotEmpty() }?.let(numbers::add)
        }

        @Suppress("DEPRECATION")
        val state = try {
          perSub?.simState ?: TelephonyManager.SIM_STATE_UNKNOWN
        } catch (_: Exception) {
          TelephonyManager.SIM_STATE_UNKNOWN
        }
        simStates.add(state)
      }

      // Fallback: no subscription list (permission missing / old device), ask
      // the telephony manager for every slot.
      if (simStates.isEmpty()) {
        val phoneCount = try {
          telephony?.phoneCount ?: 0
        } catch (_: Exception) {
          0
        }
        for (slot in 0 until phoneCount) {
          @Suppress("DEPRECATION")
          val state = try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
              telephony?.getSimState(slot) ?: TelephonyManager.SIM_STATE_UNKNOWN
            } else {
              // getSimState(int) is API 26+; older devices only expose the default.
              telephony?.simState ?: TelephonyManager.SIM_STATE_UNKNOWN
            }
          } catch (_: Exception) {
            TelephonyManager.SIM_STATE_UNKNOWN
          }
          simStates.add(state)
        }
      }

      if (numbers.isEmpty() && (hasReadNumbers || hasReadState)) {
        @Suppress("DEPRECATION")
        telephony?.line1Number?.trim()?.takeIf { it.isNotEmpty() }?.let(numbers::add)
      }

      // SIM_STATE_UNKNOWN must not read as "absent": airplane mode and some
      // OEMs report UNKNOWN while the SIM is physically there.
      val simPresent = simStates.isEmpty() ||
        activeSubs.isNotEmpty() ||
        simStates.any { it != TelephonyManager.SIM_STATE_ABSENT }

      mapOf(
        "phoneNumber" to numbers.firstOrNull(),
        "phoneNumbers" to numbers,
        "simState" to (simStates.firstOrNull() ?: TelephonyManager.SIM_STATE_UNKNOWN),
        "simStates" to simStates,
        "simPresent" to simPresent,
        "simCount" to activeSubs.size,
        "carrierName" to (telephony?.simOperatorName ?: ""),
        "hasReadNumbers" to hasReadNumbers,
        "hasReadState" to hasReadState,
      )
    }
  }

  /** Context not ready: report unknown and let the JS layer decide (no block). */
  private fun unknownInfo(): Map<String, Any?> = mapOf(
    "phoneNumber" to null,
    "phoneNumbers" to emptyList<String>(),
    "simState" to TelephonyManager.SIM_STATE_UNKNOWN,
    "simStates" to emptyList<Int>(),
    "simPresent" to true,
    "simCount" to 0,
    "carrierName" to "",
    "hasReadNumbers" to false,
    "hasReadState" to false,
  )
}
