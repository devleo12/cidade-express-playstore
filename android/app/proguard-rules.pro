# Mantém metadados suficientes para retrace dos relatórios de produção.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Capacitor native bridge and Android notification plugin
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class cidade.express.FCMBridgePlugin { *; }
-keep class cidade.express.CidadeFirebaseMessagingService { *; }
-keep class com.google.firebase.messaging.** { *; }
