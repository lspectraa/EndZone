import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Release signing. Put keystore.properties (storeFile, storePassword, keyAlias, keyPassword) next
// to settings.gradle; it and the keystore are git-ignored. Without it a release build fails, unless
// you ask for a debug-signed release to sideload: ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1 or
// -Pendzone.allowDebugSignedRelease=true. Debug builds never need it. See docs/android.md.
val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.exists()) {
        keystorePropertiesFile.inputStream().use { load(it) }
    }
}
val keystoreKeys = listOf("storeFile", "storePassword", "keyAlias", "keyPassword")
val keystoreMissing = keystoreKeys.filter { keystoreProperties.getProperty(it).isNullOrBlank() }
val keystoreStoreFile = keystoreProperties.getProperty("storeFile")?.takeIf { it.isNotBlank() }
    ?.let { rootProject.file(it) }
val releaseKeystoreReady = keystorePropertiesFile.exists() && keystoreMissing.isEmpty() &&
    keystoreStoreFile?.isFile == true
val allowDebugSignedRelease =
    providers.environmentVariable("ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE").orNull == "1" ||
        providers.gradleProperty("endzone.allowDebugSignedRelease").orNull == "true"
// Why a release build can't be signed, or null when it can.
val releaseSigningProblem: String? = when {
    keystorePropertiesFile.exists() && keystoreMissing.isNotEmpty() ->
        "keystore.properties is missing ${keystoreMissing.joinToString()}. It needs all of: " +
            "${keystoreKeys.joinToString()}. See docs/android.md (Release signing)."
    keystorePropertiesFile.exists() && keystoreStoreFile?.isFile != true ->
        "keystore.properties points at a keystore that doesn't exist: $keystoreStoreFile. " +
            "See docs/android.md (Release signing)."
    releaseKeystoreReady || allowDebugSignedRelease -> null
    else ->
        "No release keystore: add src-tauri/gen/android/keystore.properties (storeFile, " +
            "storePassword, keyAlias, keyPassword), or build a debug-signed release to sideload " +
            "with ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1 (or -Pendzone.allowDebugSignedRelease=true). " +
            "See docs/android.md (Release signing)."
}
if (!releaseKeystoreReady && allowDebugSignedRelease && releaseSigningProblem == null) {
    logger.warn(
        "WARNING: EndZone release builds are signed with this machine's DEBUG key " +
            "(ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE). Sideload only; updates from another machine " +
            "or a properly signed build will not install over it."
    )
}

android {
    compileSdk = 37
    namespace = "app.endzone.desktop"
    defaultConfig {
        applicationId = "app.endzone.desktop"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    signingConfigs {
        create("release") {
            if (releaseKeystoreReady) {
                storeFile = keystoreStoreFile
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }
    // Cleartext is allowed in every build type (AndroidManifest + network_security_config).
    buildTypes {
        getByName("debug") {
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            // No silent fallback: the debug key only when asked for (checkReleaseSigning below).
            signingConfig =
                when {
                    releaseKeystoreReady -> signingConfigs.getByName("release")
                    allowDebugSignedRelease -> signingConfigs.getByName("debug")
                    else -> null
                }
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // Media session + MediaStyle notification for background audio.
    implementation("androidx.media:media:1.7.0")
    // Scorebug OCR: ML Kit Text Recognition v2, Latin model bundled in the APK (no download).
    implementation("com.google.mlkit:text-recognition:16.0.1")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

// Fails every release build (all ABI flavors) early with a clear message when it can't be signed.
val checkReleaseSigning by tasks.registering {
    group = "verification"
    description = "Fails a release build without a complete keystore.properties, unless a " +
        "debug-signed release was asked for (ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1)."
    val problem = releaseSigningProblem
    doLast {
        if (problem != null) throw GradleException(problem)
    }
}
tasks.configureEach {
    if (name.startsWith("pre") && name.endsWith("ReleaseBuild")) dependsOn(checkReleaseSigning)
}

apply(from = file("tauri.build.gradle.kts"))
