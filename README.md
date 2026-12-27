# 🔊 Lector de PDF en voz alta

Aplicación web para **leer libros en PDF en voz alta**, con voz femenina en
español o inglés y velocidad ajustable. Funciona enteramente en el navegador:
no necesita servidor ni instalación.

## ✨ Características

- 📂 Abre cualquier PDF desde tu equipo.
- 🗣️ Lectura en voz alta con **voz femenina** en **español** o **inglés**
  (usa las voces del sistema/navegador; las femeninas aparecen marcadas con ♀).
- ⏩ **Velocidad ajustable de 0.5x hasta 2.5x**.
- ▶ Botón para **iniciar la lectura desde la parte superior de lo que ves en
  pantalla** (según el scroll actual), no desde el principio del documento.
- ⏸ **Pausa** y ⏹ **Parar** en cualquier momento.
- ⏮ ⏭ **Flechas para adelantar o retroceder párrafo** mientras lee (también con
  las teclas ← / →).
- 🟦 **Resalta el párrafo que se está leyendo** y desplaza la página para
  seguirlo.
- 📐 El PDF **se ajusta automáticamente al ancho de la pantalla** (ideal en el
  móvil) y tiene **controles de zoom** (A−, Ajustar, A+).
- 🤏 **Pellizca con dos dedos** sobre el PDF para acercar/alejar (no usa el zoom
  del navegador).
- 💾 **Tus PDFs se guardan en el dispositivo** (biblioteca 📚) y al reabrirlos
  **vuelves justo a la página donde te quedaste**.
- 🔍 **Buscador de palabras**: lista los párrafos donde aparece la palabra, con
  la coincidencia resaltada; al tocar un resultado salta a ese punto del PDF.
- ☰ **Menú desplegable** que oculta los controles para dejar más espacio al PDF,
  con un **botón flotante** para leer/pausar al instante.
- 🔊 **Voz offline (experimental)**: genera la voz en el propio teléfono (Piper
  por WASM) y la reproduce como audio real, por lo que **sigue sonando con la
  pantalla bloqueada / en segundo plano** y muestra controles en la pantalla de
  bloqueo. Se activa con el interruptor del menú; descarga el modelo de voz la
  primera vez (necesita internet esa vez).
- 🔢 **Número de página** en la esquina inferior derecha de cada hoja (p. ej. «12 / 240»).
- ⛶ **Pantalla completa**: oculta la barra de Android (los 3 botones); deslizando desde abajo aparece un momento. La app instalada ya abre así.
- ⌨️ Atajo: barra espaciadora para leer / pausar.
- 🎧 **Botón de los audífonos**: el botón de pausa/play de los audífonos
  (Bluetooth o con cable) pausa y reanuda la lectura, igual que en Spotify;
  el doble toque (siguiente pista) salta al párrafo siguiente. Funciona con la
  voz del sistema y con la voz offline. También aparecen los controles en la
  pantalla de bloqueo / notificaciones.

## 🚀 Cómo usar

Como usa módulos y carga PDF.js, lo más sencillo es abrirlo con un servidor
local (recomendado por las restricciones de seguridad del navegador con
`file://`):

```bash
# Opción 1: Python
python3 -m http.server 8000

# Opción 2: Node
npx serve .
```

Luego abre `http://localhost:8000` en tu navegador.

> También puedes abrir `index.html` directamente, pero algunos navegadores
> bloquean la carga de archivos locales; usar un servidor local evita problemas.

### Pasos

1. Pulsa **📂 Abrir PDF** y selecciona tu libro.
2. Elige **Idioma** (Español / English) y la **Voz** que prefieras.
3. Ajusta la **Velocidad** con el deslizador.
4. Haz scroll hasta donde quieras empezar y pulsa **▶ Leer**.
5. Usa **⏸ Pausa** / **▶ Reanudar** o **⏹ Parar** cuando quieras.

## 📱 Instalarla en el celular (GitHub Pages)

La app es una **PWA**: se publica en una URL y se "instala" desde el navegador.

### 1) Publicarla con GitHub Pages (una sola vez)

1. Entra a tu repositorio en GitHub.
2. Ve a **Settings** (Configuración) → **Pages**.
3. En **Source** elige **Deploy from a branch**.
4. En **Branch** selecciona `claude/pdf-text-to-speech-reader-ZGNcj` y carpeta
   **`/ (root)`**. Pulsa **Save**.
5. Espera 1–2 minutos. GitHub te mostrará la URL pública, del tipo:
   **`https://alonsobrena-rgb.github.io/book-reader/`**

### 2) Instalarla en el teléfono

Abre esa URL en el navegador del celular y:

- **Android (Chrome):** menú ⋮ → **Añadir a pantalla de inicio** / **Instalar app**.
- **iPhone (Safari):** botón **Compartir** ⬆️ → **Añadir a pantalla de inicio**.

Quedará un ícono como el de una app normal, abre a pantalla completa y
**funciona sin internet** (PDF.js va incluido en la carpeta `vendor/`): puedes
leer con la voz del sistema, usar la biblioteca, la búsqueda y el zoom sin
conexión. Los PDFs los eliges tú cada vez.

> La **voz offline (Piper)** necesita internet solo la **primera vez** para
> descargar su modelo; después también funciona sin conexión.

> 💡 En el celular las voces dependen del sistema. Android suele traer voces
> femeninas de Google en español e inglés; iPhone trae las voces de Siri.

## 🧩 Tecnología

- [PDF.js](https://mozilla.github.io/pdf.js/) para mostrar y extraer el texto.
- [Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API)
  (`speechSynthesis`) para la lectura en voz alta.

## ⚠️ Notas

- Las voces disponibles dependen de tu **sistema operativo y navegador**. Para
  obtener las mejores voces femeninas en español/inglés se recomienda
  **Google Chrome** o **Microsoft Edge** (incluyen voces neuronales de calidad).
- La lectura funciona con PDFs que contienen **texto seleccionable**. Los PDFs
  que son solo imágenes escaneadas (sin capa de texto) no se pueden leer sin OCR.
- Requiere conexión a Internet para cargar PDF.js desde el CDN.

## 📁 Estructura

```
.
├── index.html        # Estructura e interfaz
├── css/styles.css    # Estilos
├── js/app.js         # Lógica: render del PDF, párrafos, voz y resaltado
└── README.md
```
