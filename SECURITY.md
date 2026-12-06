# Seguridad y privacidad

## Principios

1. Local primero: los datos viven en el equipo del usuario; no hay servidor ni telemetría.
2. Mínimo privilegio en la frontera IPC: el WebView no puede leer archivos, rutas ni claves arbitrarias.
3. Nada externo sin acción explícita del usuario (claves, integraciones, URL).
4. Los datos externos (web, correo, archivos, manifiestos) son no fiables.

## Controles

| Riesgo | Control | Código |
|---|---|---|
| Lectura/escritura arbitraria de archivos desde el frontend | Lista blanca: solo rutas elegidas en diálogos nativos ejecutados en Rust, archivos soltados, carpetas concedidas (persistidas en `roots.json`) y el almacén propio. `..` rechazado léxicamente; se canonicaliza el ancestro existente más cercano; si falla, se deniega | `access.rs` |
| Escape de carpeta en integraciones | `contained()` exige componentes normales y verifica tras canonicalizar | `files.rs` |
| Exposición de claves API | Claves en Windows Credential Manager; inyectadas en Rust; nunca se devuelven; se ocultan en mensajes de error | `secrets.rs`, `ai.rs` |
| Redirigir el proxy de IA | URL base fija por proveedor; ruta relativa sin `..` ni `://`; Ollama solo loopback con puerto explícito | `ai.rs` |
| SSRF en «guardar enlace», ICS y GitHub | Solo http(s); se bloquean nombres locales e IP no públicas (incluidas IPv4 mapeadas, NAT64, 6to4, Teredo, CGNAT, multicast, documentación); el resolvedor DNS descarta IP no públicas (sin ventana de rebinding); cada redirección se revalida; límite de 5 MB en streaming | `files.rs` |
| Inyección de prompts | Contenido delimitado como datos; las herramientas de escritura solo proponen; confirmación obligatoria | `assistant.ts` |
| Fuga de documentos restringidos | Filtros de privacidad en RAG, herramientas, grafo, automatizaciones e historial del chat | `rag.ts`, `assistant.ts`, `handlers.ts` |
| XSS en Markdown | react-markdown sin HTML crudo; URL limitadas a http(s)/mailto/enlaces internos; los enlaces externos se abren en el navegador del sistema | `ui/kit.tsx` |
| Inyección SQL | Siempre consultas parametrizadas; FTS5 con tokens entrecomillados | `db.rs`, `search.ts` |
| Inyección de fórmulas en CSV | Prefijo `'` en celdas que empiezan por `= + - @` | `backup.ts` |
| Gasto inesperado | Presupuesto 0 por defecto; precio desconocido ⇒ rechazo; confirmación por umbral | `budget.ts` |
| Pérdida de datos | Versiones de documentos; copias VACUUM INTO; copia previa a restaurar; confirmación en acciones destructivas | `documents.ts`, `backup.ts` |

CSP estricta en `tauri.conf.json`; capacidades de Tauri mínimas (`capabilities/default.json`).

## Lo que Zinc nunca hace

- Modificar o borrar archivos originales de carpetas externas o de bóvedas de Obsidian importadas.
- Sincronizar algo distinto de la bóveda, aceptar carpetas de otros dispositivos o salir de la red local (Syncthing: sin descubrimiento global ni relés, `autoAcceptFolders` desactivado, API solo en 127.0.0.1 con clave privada).
- Indexar un buzón de correo completo.
- Incluir credenciales en exportaciones, registros o conversaciones con modelos.
- Activar facturación o llamadas de pago sin límites configurados por el usuario.

## Notificar un problema

Proyecto personal: abre una incidencia privada con el propietario del repositorio.

## GitHub (0.3)

- El token de GitHub (de `gh auth token` o guardado como `github_token` en el Administrador de credenciales) solo vive en el backend Rust; el frontend nunca lo ve.
- `gh_api` solo llega a `https://api.github.com` y rechaza rutas con esquema, host, `..` o espacios.
- Los comandos git se ejecutan sin shell (argumentos separados) y solo en carpetas que son repositorios (`.git`); los mensajes de commit no se interpretan.
- La IA trabaja en una copia local; nada llega a GitHub hasta que el usuario pulsa Push.

## Conversaciones de IA (0.4, opcional)

- Desactivado por defecto. Al activarlo se sincronizan solo `~/.claude/projects` y `~/.codex/sessions`, con los mismos dispositivos emparejados y las mismas garantías (solo red local, TLS, papelera de 14 días).
- Nunca viajan `~/.claude/.credentials.json`, `~/.codex/auth.json`, ajustes ni el índice SQLite de Codex.
- Las conversaciones pueden contener todo lo que se haya escrito o leído en ellas: actívalo solo entre equipos tuyos.

## Voz, micrófono y Ollama (0.10)

- **Permiso de micrófono**: WebView2 lo concede solo a las páginas propias de Zinc (el servidor de desarrollo únicamente en compilaciones de depuración); cualquier otro origen es denegado.
- **Micrófono abierto**: «Llamar» y «Ok Jarvis» están apagados por defecto, no arrancan con Windows ni al abrir Zinc, y mientras escuchan hay un indicador rojo en la barra de título y en la bandeja con botón para apagarlos. El audio se transcribe en el equipo (whisper.cpp) y solo se escribe un instante en un archivo temporal que se borra al terminar; en espera, lo que no empieza por «Jarvis» se descarta. Solo el texto va a la IA que se use.
- **Descargas de voz**: whisper.cpp, los modelos de dictado, Piper y su voz española se descargan solo desde Configuración → Voz, con confirmación y con tamaño y SHA-256 fijados en el código; si no coinciden, se descartan.
- **Iniciar Ollama**: el botón lanza únicamente `ollama.exe serve` desde `%LOCALAPPDATA%\Programs\Ollama`, sin shell; desde la interfaz solo llega un número de puerto y el servidor queda siempre en 127.0.0.1.
