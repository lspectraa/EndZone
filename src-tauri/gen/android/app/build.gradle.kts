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

// Release signing. The key comes from keystore.properties (storeFile, storePassword, keyAlias,
// keyPassword) next to settings.gradle, or, when that file isn't there, from the environment
// variables in keystoreEnv below. The file and the keystore are git-ignored. Without either a release
// build fails, unless you ask for a debug-signed release to sideload:
// ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1 or -Pendzone.allowDebugSignedRelease=true. Debug builds never
// need any of it. See docs/android.md. scripts/android-signing.mjs has the same rules.
// ENDZONE_ALLOW_UNSIGNED_RELEASE=1 is for publish.yml only (ADR-013): its build job has no key and makes an
// unsigned APK, which a second job signs. Android doesn't install an unsigned APK.
val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.exists()) {
        keystorePropertiesFile.inputStream().use { load(it) }
    }
}
val keystoreKeys = listOf("storeFile", "storePassword", "keyAlias", "keyPassword")
val keystoreEnv = mapOf(
    "storeFile" to "ENDZONE_ANDROID_KEYSTORE_FILE",
    "storePassword" to "ENDZONE_ANDROID_KEYSTORE_PASSWORD",
    "keyAlias" to "ENDZONE_ANDROID_KEY_ALIAS",
    "keyPassword" to "ENDZONE_ANDROID_KEY_PASSWORD",
)
// The file wins, also when it is incomplete: the two are never mixed.
val keystoreFromFile = keystorePropertiesFile.exists()
val keystoreValues: Map<String, String?> = keystoreKeys.associateWith { key ->
    val value =
        if (keystoreFromFile) keystoreProperties.getProperty(key)
        else providers.environmentVariable(keystoreEnv.getValue(key)).orNull
    value?.takeIf { it.isNotBlank() }
}
// One variable is enough to mean "sign it": a half-set environment is an error, not a fallback.
val keystoreGiven = keystoreFromFile || keystoreValues.values.any { it != null }
val keystoreMissing = keystoreKeys.filter { keystoreValues[it] == null }
val keystoreStoreFile = keystoreValues["storeFile"]?.let { rootProject.file(it) }
val releaseKeystoreReady = keystoreGiven && keystoreMissing.isEmpty() && keystoreStoreFile?.isFile == true
val keystoreSource =
    if (keystoreFromFile) "keystore.properties" else "The release signing environment"
fun keystoreNames(keys: List<String>): String =
    keys.joinToString { if (keystoreFromFile) it else keystoreEnv.getValue(it) }
val allowDebugSignedRelease =
    providers.environmentVariable("ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE").orNull == "1" ||
        providers.gradleProperty("endzone.allowDebugSignedRelease").orNull == "true"
val allowUnsignedRelease =
    providers.environmentVariable("ENDZONE_ALLOW_UNSIGNED_RELEASE").orNull == "1"
// Why a release build can't go ahead, or null when it can.
val releaseSigningProblem: String? = when {
    keystoreGiven && keystoreMissing.isNotEmpty() ->
        "$keystoreSource is missing ${keystoreNames(keystoreMissing)}. It needs all of: " +
            "${keystoreNames(keystoreKeys)}. See docs/android.md (Release signing)."
    keystoreGiven && keystoreStoreFile?.isFile != true ->
        "$keystoreSource points at a keystore that doesn't exist: $keystoreStoreFile. " +
            "See docs/android.md (Release signing)."
    allowUnsignedRelease && (keystoreGiven || allowDebugSignedRelease) ->
        "ENDZONE_ALLOW_UNSIGNED_RELEASE=1 asks for an APK without a signature, so it can't be used " +
            "together with a release key or ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE. " +
            "See docs/android.md (Release signing)."
    allowUnsignedRelease -> null
    releaseKeystoreReady || allowDebugSignedRelease -> null
    else ->
        "No release keystore: add src-tauri/gen/android/keystore.properties (storeFile, " +
            "storePassword, keyAlias, keyPassword), set ${keystoreEnv.values.joinToString()}, " +
            "or build a debug-signed release to sideload " +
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
        // Not 37 yet: for apps that target it, Android 17 blocks the home network (tuners, playlists,
        // add-ons, streams, the WebView's too) until the user grants ACCESS_LOCAL_NETWORK, which
        // EndZone doesn't ask for. See docs/android.md (Android versions).
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    signingConfigs {
        create("release") {
            if (releaseKeystoreReady) {
                storeFile = keystoreStoreFile
                storePassword = keystoreValues["storePassword"]
                keyAlias = keystoreValues["keyAlias"]
                keyPassword = keystoreValues["keyPassword"]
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
            // null is an unsigned APK, which the same check allows only for publish.yml.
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
    description = "Fails a release build without a complete release key (keystore.properties or the " +
        "ENDZONE_ANDROID_* variables), unless a debug-signed release was asked for " +
        "(ENDZONE_ALLOW_DEBUG_SIGNED_RELEASE=1) or publish.yml's unsigned one " +
        "(ENDZONE_ALLOW_UNSIGNED_RELEASE=1)."
    val problem = releaseSigningProblem
    doLast {
        if (problem != null) throw GradleException(problem)
    }
}
tasks.configureEach {
    if (name.startsWith("pre") && name.endsWith("ReleaseBuild")) dependsOn(checkReleaseSigning)
}

apply(from = file("tauri.build.gradle.kts"))
