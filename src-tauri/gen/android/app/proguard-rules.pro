# EndZone release rules (the Tauri and wry rules are generated next to this file at build time).

# Tauri finds plugins and their commands by reflection, and parses @InvokeArg classes with Jackson.
-keep @app.tauri.annotation.TauriPlugin public class * { *; }
-keep @app.tauri.annotation.InvokeArg public class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command public <methods>;
}

# Our native helpers (media service, PiP, OCR) are referenced from the manifest and the plugins.
-keep class app.endzone.desktop.** { *; }

# Keep line numbers so crash reports point somewhere useful.
-keepattributes SourceFile,LineNumberTable
