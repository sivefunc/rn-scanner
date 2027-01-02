package com.margelo.nitro.rnscanner

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfoProvider

/**
 * React Native package of react-native-scanner, found by autolinking. It has no classic native modules: its
 * only job is to load `libRnScanner.so`, which registers the Nitro HybridObjects.
 */
class RnScannerPackage : BaseReactPackage() {
  override fun getModule(
    name: String,
    reactContext: ReactApplicationContext,
  ): NativeModule? = null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider { HashMap() }

  companion object {
    init {
      RnScannerOnLoad.initializeNative()
    }
  }
}
