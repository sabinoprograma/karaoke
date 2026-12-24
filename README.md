# YT-Karaoke 🎤

App web de karaoke con React + Vite + Tailwind CSS v4 + Firebase, pensada para juntadas y fiestas.

## Características

- **Búsqueda en 3 capas para cuidar la cuota de YouTube:**
  1. Caché local en `localStorage` (2 h, solo limpia sus propias claves).
  2. Caché compartida en Firestore (24 h para categorías / 6 h para búsquedas) si las reglas lo permiten.
  3. **Proxy serverless opcional** (`worker/` para Cloudflare Workers) o **pool rotativo de API keys** (`VITE_YT_API_KEYS`) con round-robin y descarte automático de keys agotadas o inválidas.
- **Modo 0 cuota (pegar link directo):** aceptá cualquier link de YouTube (`watch`, `youtu.be`, `shorts`, `music`) o ID y cargá título/miniatura con oEmbed público.
- **Cola de reproducción con nombre del cantante** + reordenamiento y **auto-siguiente** al terminar el video (vía YouTube IFrame Player API).
- **Sala en vivo con QR:** compartí el código/QR para que todos sumen canciones desde el celular en tiempo real (usando Firebase Firestore).
- **Modo TV (pantalla completa)**, **modo claro/oscuro real**, favoritos e historial sin duplicados (funciona con Firebase o con `localStorage` si no está configurado).

## Configuración

1. Instalá dependencias:
   ```bash
   npm install
   ```
2. Copiá `.env.example` a `.env` y completá las variables:
   ```bash
   cp .env.example .env
   ```
   - `VITE_FIREBASE_*`: configuración web de tu proyecto Firebase (Auth anónima + Firestore).
   - `VITE_YT_PROXY_URL` *(recomendado)*: URL de tu Cloudflare Worker (`worker/`).
   - `VITE_YT_API_KEYS` *(alternativa)*: una o varias API keys de YouTube separadas por coma, restringidas por **HTTP referrer** (`https://tu-usuario.github.io/*`) y solo a **YouTube Data API v3**.

3. Corré en desarrollo:
   ```bash
   npm run dev
   ```

## Reglas sugeridas de Firestore

Para favoritos, historial, caché compartida opcional y salas en vivo:

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /artifacts/{appId}/users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
    match /artifacts/{appId}/public/data/searchCache/{docId} {
      allow read, write: if request.auth != null;
    }
    match /artifacts/{appId}/rooms/{roomId} {
      allow read, write: if request.auth != null;
    }
  }
}
```

## Deploy en GitHub Pages

```bash
npm run deploy
```

Esto compila `dist/` (con `base: './'`) y lo publica limpio en la rama `gh-pages` sin subir `.env`.

## Proxy opcional en Cloudflare Workers (`worker/`)

Si querés ocultar las API keys de YouTube del navegador y sumar caché compartida en el edge:

```bash
cd worker
npx wrangler login
npx wrangler secret put YT_API_KEYS   # keys separadas por coma, SIN restricción HTTP referrer
npx wrangler deploy
```

Después configurá `VITE_YT_PROXY_URL` con la URL que te devuelve Wrangler.
