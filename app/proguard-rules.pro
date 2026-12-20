# Keep all native BYOK package classes and WebView JS bridge methods
-keep class com.kaoyan28.byok.** { *; }

-keepattributes JavascriptInterface,Annotation
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
