# Furthurr Mobile Launch

Compila, instala y ejecuta apps **Android** e **iOS** desde el panel lateral de **Kiro** o **Visual Studio Code**, sin cambiar de editor. Los mensajes de compilación y los logs de la app aparecen en el mismo canal de salida.

## Instalación

1. Consigue el archivo `furthurr-mobile-launch-1.0.1.vsix`. Para instalar la extensión solo necesitas ese archivo; no necesitas descargar el código fuente ni instalar Node.js.
2. En Kiro o VS Code, abre la paleta de comandos (`⌘⇧P` en macOS, `Ctrl+Shift+P` en Linux), ejecuta **Extensions: Install from VSIX…** y selecciona el archivo. Si el editor pide recargar la ventana, hazlo.
3. Si tienes instaladas **Furthurr Android Launch** o **Furthurr iOS Launch**, deshabilítalas para evitar comandos duplicados.
4. Abre la carpeta local del proyecto móvil. Márcala como de confianza solo si conoces el código: al compilar, la extensión ejecuta las herramientas de construcción del proyecto.

La extensión requiere un editor de escritorio compatible con la API de VS Code **1.95 o superior**. El VSIX no instala las herramientas de desarrollo móvil.

| Plataforma | Requisitos |
| --- | --- |
| **Android** · macOS o Linux | JDK compatible con el proyecto, Gradle Wrapper (`gradlew`), Android SDK con Emulator, Platform-Tools y Build-Tools, y al menos un emulador creado en Android Studio. |
| **iOS** · solo macOS | Xcode seleccionado como herramienta de desarrollo, un runtime y un simulador iOS, y un scheme compartido. Instala antes las dependencias que requiera el proyecto, como CocoaPods si aplica. |

No se admiten Windows, espacios de trabajo remotos o virtuales, ni la instalación de conjuntos de APK divididos (*split APKs*). Android usa un emulador, no un dispositivo físico.

## Primer lanzamiento

1. Haz clic en el **cohete Furthurr Mobile** de la barra izquierda.
2. Elige la plataforma y su configuración:
   - **Android:** selecciona el **emulador** y la **variante Gradle**, por ejemplo `DemoDebug`. El selector muestra el nombre asignado en Android Studio.
   - **iOS:** selecciona el **simulador** y el **scheme**. Si hay varios proyectos o workspaces de Xcode, elige el que corresponde a la app.
3. Pulsa **Compilar y ejecutar**. Sigue el progreso en **Salida → Furthurr Mobile Launch**. Cuando aparezca **«Listo»**, la app ya se instaló y abrió en el destino seleccionado.

Si tienes un espacio de trabajo con varias carpetas, el panel usa la del archivo activo o, si no hay una, la primera. También puedes lanzar la app desde la barra inferior con **Furthurr Android** o **Furthurr iOS**.

## Controles del panel

| Control | Qué hace |
| --- | --- |
| **Ejecutar de nuevo** | Vuelve a compilar, instalar y abrir la app con la última selección exitosa de esa carpeta. La selección se conserva al recargar el editor. |
| **Cancelar compilación** | Aparece mientras Gradle o Xcode compilan. Detiene el flujo antes de instalar o abrir la app, sin cerrar el emulador o simulador. También está disponible en la notificación de progreso. |
| **Ver salida** | Abre el canal **Furthurr Mobile Launch** con la salida de compilación y los logs de la app. |
| **Detener logs** | Detiene la captura sin cerrar la app. Para reanudarla sin recompilar, ejecuta **Furthurr: Ver logs de la app** desde la paleta. |
| **Diagnosticar entorno** | Comprueba las herramientas y los destinos disponibles e indica qué revisar. No compila ni instala nada. |

Los logs se capturan automáticamente al abrir la app. En Android, la captura sigue al proceso cuando la app se reinicia. En iOS, muestra el registro unificado del ejecutable en el simulador, no toda la salida de depuración de Xcode. Revisa los logs antes de compartirlos: pueden contener información sensible generada por la app.

## Configuración y problemas comunes

- **No se detecta el SDK de Android:** ejecuta **Furthurr: Diagnosticar entorno**. La extensión busca el SDK en `ANDROID_HOME`, `ANDROID_SDK_ROOT` y rutas habituales. Si hace falta, configura `furthurrAndroid.sdkPath` con la ruta absoluta del SDK en los ajustes de usuario.
- **El proyecto Android no está en la raíz o el módulo no se llama `app`:** usa `furthurrAndroid.projectPath` para señalar la carpeta con `gradlew` y `furthurrAndroid.module` para indicar el módulo, por ejemplo `features:app`. Puedes fijar `furthurrAndroid.variant`, por ejemplo `DemoDebug`.
- **No aparece el scheme de iOS:** verifica que esté marcado como compartido en Xcode. Puedes fijar `furthurrIos.projectPath` (ruta relativa del `.xcworkspace` o `.xcodeproj`), `furthurrIos.scheme` y `furthurrIos.configuration` (por defecto, `Debug`).
- **No aparece el cohete después de instalar:** confirma que la extensión esté habilitada y ejecuta **Developer: Reload Window**. Asegúrate de haber abierto una carpeta local de confianza.

## Empaquetar desde el código

Para generar el VSIX necesitas Node.js 22 LTS o superior:

```sh
npm ci
npm test
npm run package
```

El VSIX se genera en la raíz. Antes de distribuir uno nuevo, pruébalo en perfiles limpios de Kiro y VS Code con un proyecto de cada plataforma que quieras admitir. Comparte el archivo mediante un canal de confianza y, si publicas su suma SHA-256, permite que el equipo compruebe que recibió el mismo archivo.

## Autor

<a href="https://furthurr.github.io/" target="_blank" rel="noopener noreferrer">Pedro G. V. @furthurr</a>

- **GitHub:** https://github.com/furthurr

## Licencia

[MIT](LICENSE.txt)
