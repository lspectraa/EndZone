# EndZone release rules (the Tauri and wry rules are generated next to this file at build time).

# Tauri finds plugins and their commands by reflection, and parses @InvokeArg classes with Jackson.
-keep @app.tauri.annotation.TauriPlugin public class * { *; }
-keep @app.tauri.annotation.InvokeArg public class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command public <methods>;
}

# Our native helpers (media service, PiP, OCR) are referenced from the manifest and the plugins.
-keep class app.endzone.desktop.** { *; }

# ML Kit's scorebug text reader. It creates its registrars (TextRegistrar and others, named in the
# merged manifest) by reflection. The library's own rule keeps the classes and not their
# constructors, and from Android Gradle Plugin 9 R8 no longer keeps a constructor that no rule names
# (android.r8.strictFullModeForKeepRules). Without this, TextRecognition.getClient() throws in every
# release build and no clock is read on the phone (ez-040).
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }

# Keep line numbers so crash reports point somewhere useful.
-keepattributes SourceFile,LineNumberTable
