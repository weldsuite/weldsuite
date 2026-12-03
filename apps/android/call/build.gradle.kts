/**
 * Calls on LiveKit for the apps that have them (ADR CHAT-008, MEET-007):
 * WeldChat's calls and WeldMeet's meetings. The room (connecting, the camera
 * and microphone, who is in it and their tracks), the call's audio routes
 * and the video views. What rings, and each app's call screens, stay in the
 * app.
 */
plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "org.weldsuite.call"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        isCoreLibraryDesugaringEnabled = true
    }

    buildFeatures {
        compose = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

kotlin {
    jvmToolchain(17)
}

dependencies {
    coreLibraryDesugaring(libs.desugar.jdk.libs)
    api(project(":ui"))
    // LiveKit's audio routing (Twilio's audioswitch) is published on JitPack
    // only, which this build doesn't use: calls route their audio themselves
    // ([CallAudio]).
    api(libs.livekit.android) {
        exclude(group = "com.github.davidliu", module = "audioswitch")
    }
    testImplementation(libs.junit)
}
