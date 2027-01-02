# ONNX Runtime for iOS: the `onnxruntime.xcframework` (a static library) inside the official NuGet
# package Microsoft.ML.OnnxRuntime, pinned by version and by the sha256 of the .nupkg file. A
# different file fails `pod install` instead of being used. Keep the version equal to
# onnxruntime-web and to the Android AAR (see AGENTS.md).
#
# Why NuGet: the `onnxruntime-c` pod downloads from download.onnxruntime.ai, which failed TLS on
# 2026-11-29. Why here and not in an npm `postinstall`: Bun and pnpm do not run the install
# scripts of dependencies unless the app trusts them, so the download would silently not happen;
# the podspec runs on every `pod install`, only on iOS. CocoaPods does not run `prepare_command`
# for local (`:path`) pods, which is how React Native autolinking installs this one, so the work is
# done when the podspec is read.
#
# The framework is extracted into ios/onnxruntime/ (git-ignored). The .nupkg (160 MB) is kept in
# a cache directory, so reinstalling node_modules does not download it again:
# $RNSCANNER_CACHE_DIR, else ~/Library/Caches/react-native-scanner.

require "digest"
require "fileutils"
require "tmpdir"

module RnScannerOnnxRuntime
  VERSION = "1.31.1"
  NUPKG_SHA256 = "6871ccbc97f3d5bdb4095a1dcec33aa78d56f6ed8de5980ef5fa1d9f2e7c679a"
  NUPKG_URL = "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/#{VERSION}/" \
              "microsoft.ml.onnxruntime.#{VERSION}.nupkg"
  # Inside the .nupkg (a zip): the xcframework, zipped again.
  XCFRAMEWORK_ZIP = "runtimes/ios/native/onnxruntime.xcframework.zip"

  # Makes `<dir>/onnxruntime.xcframework` (plus ONNX Runtime's LICENSE) exist for the pinned
  # package; does nothing when it already does. Returns the xcframework's path.
  def self.vendor(dir)
    framework = File.join(dir, "onnxruntime.xcframework")
    stamp = File.join(dir, ".nupkg-sha256")
    return framework if File.directory?(framework) && File.exist?(stamp) &&
                        File.read(stamp).strip == NUPKG_SHA256

    nupkg = cached_nupkg
    Pod::UI.puts "[react-native-scanner] Extracting ONNX Runtime #{VERSION} for iOS into #{dir}"
    FileUtils.rm_rf(dir)
    FileUtils.mkdir_p(File.dirname(dir))
    Dir.mktmpdir("rnscanner-ort", File.dirname(dir)) do |tmp|
      run!("unzip", "-q", nupkg, XCFRAMEWORK_ZIP, "LICENSE", "-d", tmp)
      run!("unzip", "-q", File.join(tmp, XCFRAMEWORK_ZIP), "-d", File.join(tmp, "out"))
      FileUtils.mv(File.join(tmp, "LICENSE"), File.join(tmp, "out", "LICENSE"))
      File.write(File.join(tmp, "out", ".nupkg-sha256"), NUPKG_SHA256)
      FileUtils.mv(File.join(tmp, "out"), dir)
    end
    framework
  end

  # The pinned .nupkg in the cache directory, downloaded first if it is missing or does not match.
  def self.cached_nupkg
    cache = ENV.fetch("RNSCANNER_CACHE_DIR", File.join(Dir.home, "Library", "Caches", "react-native-scanner"))
    FileUtils.mkdir_p(cache)
    nupkg = File.join(cache, "microsoft.ml.onnxruntime.#{VERSION}.nupkg")
    return nupkg if File.exist?(nupkg) && Digest::SHA256.file(nupkg).hexdigest == NUPKG_SHA256

    Pod::UI.puts "[react-native-scanner] Downloading ONNX Runtime #{VERSION} for iOS (160 MB) from #{NUPKG_URL}"
    # One partial file per process, so concurrent installs do not write or rename each other's.
    # Removed whatever happens (a failed download leaves none behind); renamed away on success.
    part = "#{nupkg}.#{Process.pid}.part"
    begin
      run!("curl", "--fail", "--location", "--silent", "--show-error", "--retry", "3",
           "--output", part, NUPKG_URL)
      sha256 = Digest::SHA256.file(part).hexdigest
      if sha256 != NUPKG_SHA256
        raise "[react-native-scanner] #{NUPKG_URL} has sha256 #{sha256}, expected #{NUPKG_SHA256}. The " \
              "ONNX Runtime package is pinned by hash; a different file is not used."
      end
      File.rename(part, nupkg)
    ensure
      FileUtils.rm_f(part)
    end
    nupkg
  end

  def self.run!(*command)
    system(*command, exception: true)
  rescue StandardError => e
    raise "[react-native-scanner] `#{command.join(' ')}` failed: #{e.message}"
  end
end
