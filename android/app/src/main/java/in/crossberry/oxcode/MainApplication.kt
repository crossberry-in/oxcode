package `in`.crossberry.oxcode

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.defaults.DefaultReactNativeHost
import `in`.crossberry.oxcode.download.DownloadPackage
import `in`.crossberry.oxcode.storage.StoragePackage
import `in`.crossberry.oxcode.vector.VectorBoxPackage
import `in`.crossberry.oxcode.webscraper.WebScraperPackage
import `in`.crossberry.oxcode.pdfparser.PdfParserPackage
import `in`.crossberry.oxcode.scheduledjobs.ScheduledJobsPackage
import `in`.crossberry.oxcode.sharedcontent.SharedContentPackage
import `in`.crossberry.oxcode.quickcontext.QuickContextPackage
import `in`.crossberry.oxcode.assistant.AssistantPackage
import `in`.crossberry.oxcode.messaging.MessagingPackage
import `in`.crossberry.oxcode.alarms.AlarmPackage
import `in`.crossberry.oxcode.loopbackauth.LoopbackAuthPackage
import `in`.crossberry.oxcode.network.SafeCookieJarContainer
import `in`.crossberry.oxcode.shell.ShellPackage

class MainApplication : Application(), ReactApplication {

  override val reactNativeHost: ReactNativeHost =
      object : DefaultReactNativeHost(this) {
        override fun getPackages(): List<ReactPackage> =
            PackageList(this).packages.apply {
              add(DeviceInfoPackage())
              add(KeepAwakePackage())
              add(ScreenLockPackage())
              add(DownloadPackage())
              add(StoragePackage())
              add(VectorBoxPackage())
              add(WebScraperPackage())
              add(PdfParserPackage())
              add(ScheduledJobsPackage())
              add(SharedContentPackage())
              add(QuickContextPackage())
              add(AssistantPackage())
              add(MessagingPackage())
              add(AlarmPackage())
              add(LoopbackAuthPackage())
              add(ShellPackage())
            }

        override fun getJSMainModuleName(): String = "index"

        override fun getUseDeveloperSupport(): Boolean = BuildConfig.DEBUG

        override val isNewArchEnabled: Boolean = BuildConfig.IS_NEW_ARCHITECTURE_ENABLED
        override val isHermesEnabled: Boolean = BuildConfig.IS_HERMES_ENABLED
      }

  override val reactHost: ReactHost
    get() = getDefaultReactHost(applicationContext, reactNativeHost)

  override fun onCreate() {
    super.onCreate()
    SafeCookieJarContainer.install(this)
    loadReactNative(this)
  }
}
