plugins {
    id("com.android.application") version "8.13.0"
}

// Release signing comes from CI secrets; without them the release APK is signed with the debug key.
val keystore: String? = System.getenv("SIGNING_KEYSTORE")

android {
    namespace = "io.github.justzerberus.mdt"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.justzerberus.mdt"
        minSdk = 26
        targetSdk = 36
        versionCode = (System.getenv("VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("VERSION_NAME") ?: "dev"
    }

    // The app is the web app in ../web, served from assets.
    sourceSets["main"].assets.srcDirs("../web")

    signingConfigs {
        create("release") {
            if (keystore != null) {
                storeFile = file(keystore)
                storePassword = System.getenv("SIGNING_PASSWORD")
                keyAlias = "release"
                keyPassword = System.getenv("SIGNING_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs[if (keystore != null) "release" else "debug"]
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
}
