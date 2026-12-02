# Cidade Express Android 1.0.48

Sincronizado com a atualização da Batch API de 26/11/2026. Em Suporte da loja → Imagens IA, o Administrador Principal pode enviar até 50 produtos sem foto e acompanhar o lote ao retornar à tela. Mantidos Capacitor, Firebase, identificador cidade.express e configuracao de assinatura.

No CMD, na raiz: `npm ci`, `npm run android:sync`, `cd android`, `gradlew.bat :app:bundleRelease`. Use JDK 21 e Android SDK 36. Configure a chave de upload original em android/keystore.properties antes de compilar. Nao envie a chave ao Git. Verifique a assinatura com jarsigner -verify. O AAB fica em android/app/build/outputs/bundle/release/. Se o Play Console ja tiver versionCode 48 ou maior, incremente antes de compilar.

A compilação e a assinatura do AAB requerem o ambiente Android e a chave de upload. Nao executar migrations ou redeploy de backend apenas para atualizar o Android.
