# LiveKit's default audio handler uses Twilio's audioswitch, which the build
# leaves out (JitPack only); the apps hand LiveKit their own audio handler
# (org.weldsuite.call.CallAudio), so those classes are never loaded.
-dontwarn com.twilio.audioswitch.**
-keep class io.livekit.android.** { *; }
-keep class livekit.org.webrtc.** { *; }
