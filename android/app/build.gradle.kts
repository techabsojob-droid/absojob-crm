plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.absojob.calls"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.absojob.calls"
        minSdk = 24
        targetSdk = 35
        versionCode = 2
        versionName = "1.1"
        // CRM address filled in on first start; can be changed in the app
        buildConfigField("String", "DEFAULT_SERVER", "\"${System.getenv("CRM_URL") ?: ""}\"")
    }

    // A fixed signing key (from CI secrets) lets new versions install over old ones
    val ks = System.getenv("ANDROID_KEYSTORE_FILE")
    signingConfigs {
        if (ks != null) create("release") {
            storeFile = file(ks)
            storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("ANDROID_KEY_ALIAS")
            keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (ks != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.work:work-runtime-ktx:2.9.1")
}
