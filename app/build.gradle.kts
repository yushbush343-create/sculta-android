plugins {
    id("com.android.application")
}

android {
    namespace = "dev.sculta.mobile"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.sculta.mobile"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
}
