plugins {
    id("com.android.application")
}

android {
    namespace = "dev.sculta.mobile"
    compileSdk = 35
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "dev.sculta.mobile"
        minSdk = 26
        targetSdk = 34
        versionCode = 7
        versionName = "0.4.3"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        jniLibs {
            // The bundled cloudflared executable is launched through ProcessBuilder.
            useLegacyPackaging = true
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

// Allow local QA builds to upgrade a same-key debug install without
// changing the release version or the ordinary development build.
val gap2QaCode = providers.gradleProperty("gap2QaVersionCode")
androidComponents.onVariants(androidComponents.selector().withBuildType("debug")) { variant ->
    if (gap2QaCode.isPresent) {
        val code = gap2QaCode.get().toInt()
        require(code in 8..2100000000)
        variant.outputs.forEach { output ->
            output.versionCode.set(code)
            output.versionName.set("0.4.3-gap2-qa$code")
        }
    }
}
