# R8 keep rules applied to the app's release build.
# libplayer.so binds its JNI entry points to dev.jdtech.mpv.MpvPlayer by name, and the AAR's own rule
# reaches the app only when it is consumed as an AAR, not through files().
-keep class dev.jdtech.mpv.** { *; }
-keep class expo.modules.mpvplayer.** { *; }
