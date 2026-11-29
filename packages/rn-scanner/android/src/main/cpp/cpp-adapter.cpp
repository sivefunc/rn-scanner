// Entry point of libRnScanner.so: registers the Nitro HybridObjects when the library is loaded.
#include <fbjni/fbjni.h>
#include <jni.h>

#include "RnScannerOnLoad.hpp"

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  return facebook::jni::initialize(vm, [] { margelo::nitro::rnscanner::registerAllNatives(); });
}
