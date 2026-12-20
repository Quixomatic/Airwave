Pod::Spec.new do |s|
  s.name           = 'AirwaveMedia'
  s.version        = '0.0.0'
  s.summary        = 'Airwave Mobile: Now Playing and remote command controls.'
  s.author         = 'Airwave'
  s.homepage       = 'https://github.com/Quixomatic/Airwave'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVKit', 'MediaPlayer'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift}'
end
