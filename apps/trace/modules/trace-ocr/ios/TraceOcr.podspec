Pod::Spec.new do |s|
  s.name           = 'TraceOcr'
  s.version        = '1.0.0'
  s.summary        = 'On-device text recognition for Trace, backed by Apple Vision.'
  s.description    = <<-DESC
    Wraps VNRecognizeTextRequest. Runs entirely on device: no image, and no
    recognised text, ever leaves the phone from this module.
  DESC
  s.author         = ''
  s.homepage       = 'https://github.com/HypedMo0n/market-intelligence-dashboard'
  s.platforms      = { :ios => '15.1', :tvos => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Vision and CoreImage are system frameworks; no third-party dependency and no
  # network access is introduced by this module.
  s.frameworks = 'Vision', 'CoreImage', 'ImageIO'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
