# OpenDive

**Open-source real-time AI desktop agent for Windows, inspired by OpenAI Skydive — bring your own API key (BYOK) from any AI provider.**

Controla tu PC con Windows por **voz o texto en tiempo real**, con un overlay transparente que señala, dibuja, escribe y opera cualquier aplicación de Windows sin depender de una suscripción cerrada ni de un único proveedor de IA.

---

## ¿Por qué OpenDive es rápido y preciso como Skydive?

Los agentes tradicionales de "computer use" son lentos porque capturan pantalla → esperan toda la respuesta JSON → adivinan píxeles → hacen un clic → repiten. **OpenDive** implementa una arquitectura de 3 niveles optimizada específicamente para **Windows 10/11**:

1. **Nivel 0 — Router Local Instantáneo (`< 20 ms`, \$0 en API)**: Comandos directos en español o inglés (*"baja"*, *"copiar"*, *"abre la calculadora"*, *"nueva pestaña"*, *"sube el volumen"*, *"limpia la pantalla"*) se ejecutan al instante sin llamar a la nube.
2. **Nivel 1 — Puente Nativo Persistente de Windows (`native/win-bridge.ps1`)**:
   - Un único demonio persistente en .NET/C# (incluido en Windows 10/11, **cero compilación C++ / `node-gyp`**) con conciencia DPI `PerMonitorV2`.
   - Extrae el árbol **Windows UI Automation (UIA)** de la ventana activa y numera los controles interactivos (`#1`, `#2`, …, `#N`) con **Set-of-Marks** grabado opcionalmente en la captura JPEG.
   - **Re-verificación JIT** antes de hacer clic: comprueba que el elemento `#N` siga en su lugar antes de pulsar.
   - Entrada Win32 `SendInput` con deslizamiento suave Bezier y escritura Unicode real (soporta tildes, `ñ`, `¿¡`, emojis en cualquier distribución de teclado).
   - Excluye automáticamente el overlay de OpenDive de las capturas (`WDA_EXCLUDEFROMCAPTURE`), evitando parpadeos y confusiones visuales.
3. **Nivel 2 — Streaming DSL Línea por Línea + Failover Multi-Proveedor**:
   - En lugar de esperar el JSON completo, OpenDive ejecuta cada línea del protocolo DSL (`SAY`, `CLICK #N`, `TYPE`, `HOTKEY`, `POINT`, `CIRCLE`, `ARROW`, `NOTE`, `WAIT_CHANGE`) **en el mismo milisegundo en que llega el salto de línea `\n` por SSE**.

---

## Proveedores de IA soportados (BYOK)

Usa la API key que prefieras — o combina varias con **Failover Automático**:

| Proveedor | Modelos recomendados | Visión | Voz (STT) |
| --- | --- | --- | --- |
| **Google Gemini** | `gemini-2.5-flash` (ultrarrápido), `gemini-2.5-pro` | Sí | Sí (Gemini Audio) |
| **OpenAI** | `gpt-4o`, `gpt-4.1`, `gpt-4.1-mini` | Sí | Sí (`whisper-1`) |
| **Anthropic Claude** | `claude-sonnet-4-20250514`, `claude-3-5-haiku-latest` (con Prompt Caching) | Sí | — |
| **OpenRouter** | 200+ modelos (`gemini-2.5-flash`, `claude-sonnet-4`, `qwen2.5-vl-72b`) | Sí | — |
| **Groq** | `llama-4-scout`, `llama-3.3-70b` | Sí / UIA | Sí (`whisper-large-v3-turbo` ~200ms) |
| **Ollama / LM Studio (100% Local)** | `qwen2.5vl:7b`, `llama3.2-vision:11b`, `gemma3:12b` | Sí | Whisper local (`whisper.cpp`) |
| **Custom OpenAI-Compatible** | DeepSeek, Together, xAI Grok, vLLM, etc. | Configurable | — |

> **Tip**: Incluso modelos **sin visión** (solo texto, como Llama 3.3 en Groq) funcionan en OpenDive gracias a la extracción del árbol **Windows UI Automation (`#1..#N`)**!

---

## Seguridad y Control Humano

- **Doble `Esc`** (o `Ctrl+Shift+Esc`): detiene instantáneamente el agente y cancela el stream en curso.
- **Prioridad física del mouse (Human Override)**: si mueves tu mouse manualmente mientras OpenDive actúa, cede el control y se pausa al instante.
- **Puerta de aprobación local (`SafetyGuard`)**: intercepta clics destructivos (*Eliminar*, *Pagar*, *Enviar*, *Formatear*), atajos peligrosos (`Alt+F4`, `Shift+Delete`) y comandos destructivos de terminal (`rm -rf`, `diskpart`) pidiendo confirmación interactiva en pantalla.
- **Exclusión de ventanas privadas**: por defecto bloquea la captura cuando detecta `1Password`, `Bitwarden`, `KeePass`, `LastPass`, `InPrivate` o `Incognito` (totalmente editable).
- **Modo Guía (Dry-Run)**: cambia con un clic entre **Actuar** y **Guía**; en modo Guía, OpenDive nunca hace clic — solo dibuja flechas, círculos, punteros y notas en pantalla.
- **API Keys cifradas**: las claves se guardan cifradas localmente usando Windows DPAPI (`Electron safeStorage`).

---

## Instalación y Uso en Windows 10 / 11

### Requisitos
- **Windows 10 (2004+) o Windows 11**
- **Node.js 20 o 22+**

### Ejecutar desde código fuente
```bash
git clone https://github.com/LionLeon1/opendive.git
cd opendive
npm install
npm start
```

### Compilar instalador `.exe` y versión portable para Windows
```bash
npm run build:win
```
Los ejecutables quedarán listos en `release/` (`OpenDive Setup x.y.z.exe` y `OpenDive-x.y.z-portable-win-x64.exe`).

### Atajos de teclado
- `Ctrl + Space`: Mostrar / ocultar la barra flotante de OpenDive
- `Ctrl + Shift + Space`: Activar grabación de voz instantánea (con VAD *Noise-Escape*)
- `Esc` × 2 (o `Ctrl + Shift + Esc`): Detención de emergencia inmediata

---

## Desarrollo y Pruebas

En Linux/macOS (o en CI), OpenDive utiliza automáticamente [`MockDesktopBridge`](src/core/bridge/MockDesktopBridge.ts) para ejecutar la suite de pruebas sin necesidad de Windows:

```bash
npm run typecheck
npm test
npm run build
```

## Licencia

MIT © 2026 OpenDive Contributors
