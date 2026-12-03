# Arquitectura

## Visión general

```
┌──────────────────────────── WebView2 (React 19 + TypeScript) ───────────────────────────┐
│  src/ui        vistas, shell, kit de componentes, estado (Zustand), grafo (sigma 4)      │
│  src/ai        proveedores, enrutador, presupuesto, RAG, asistente, conversaciones       │
│  src/automations  motor y manejadores        src/integrations  conectores               │
│  src/core      servicios de dominio + migraciones (dueños del esquema)                   │
│        │ Db port (query/execute/batch)            │ Platform port (archivos, IA, claves)  │
└────────┼──────────────────────────────────────────┼──────────────────────────────────────┘
         │ invoke()                                  │ invoke() / Channel (streaming)
┌────────▼──────────────────────────── Rust (Tauri 2) ▼──────────────────────────────────────┐
│ db.rs      una conexión rusqlite (WAL, FK) tras un Mutex; consultas parametrizadas         │
│ files.rs   almacén por contenido, copias (VACUUM INTO), lectura externa, url_fetch (SSRF)  │
│ access.rs  lista blanca de rutas: solo las elegidas en diálogos nativos o soltadas         │
│ ai.rs      proxy HTTP a proveedores: URL base fija, inyecta la clave, la oculta en errores │
│ secrets.rs Administrador de credenciales de Windows (keyring)                             │
│ vault.rs   bóveda Markdown, adjuntos y eventos del observador
│ pty.rs     terminales PTY nativas
│ sync.rs    gestión del proceso y API local de Syncthing
│ lib.rs     bandeja del sistema, instancia única, cierre a bandeja, drag&drop               │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Decisiones clave

- **El frontend es dueño del dominio.** Esquema, migraciones y lógica viven en TypeScript (`src/core`). El backend expone primitivas genéricas y seguras. Así las pruebas ejecutan exactamente las mismas migraciones y servicios contra SQLite real (`node:sqlite`) sin levantar Tauri.
- **Dos puertos**: `Db` (SQL) y `Platform` (todo lo nativo). Producción usa `tauriDb`/`tauriPlatform` (`src/app.ts` es la raíz de composición); las pruebas usan `tests/nodeDb.ts` y `tests/fakePlatform.ts`.
- **Referencias entre entidades** como cadenas `tipo:id` (`doc:`, `task:`, `project:`, `goal:`, `event:`, `tag:`, `entity:`, `journal:`, `missing:`). Relaciones, etiquetas, colecciones y posiciones del grafo las usan.
- **Bus de eventos** (`core/bus.ts`): los servicios emiten un tema al escribir y las vistas se recargan (`useData`) sin sondeo.
- **Las claves nunca llegan al frontend.** `ai.rs` añade la cabecera de autenticación; la interfaz solo sabe si existe una clave.
- **Rutas**: el frontend no puede pedir leer una ruta arbitraria. Solo funcionan rutas concedidas por un diálogo nativo ejecutado en Rust, archivos soltados en la ventana o el almacén de datos propio (`access.rs`).
- **Originales intactos**: importar copia el archivo a `files/ab/<sha256>.<ext>`; las integraciones leen las carpetas externas y nunca escriben en ellas.

## Flujos principales

- **Importación**: diálogo/soltar → `file_import` (copia, hash) → `processing.ts` (extractor por tipo: texto, PDF con pdf.js, DOCX con mammoth; imágenes/audio solo metadatos) → `documents` → enlaces wiki, etiquetas en línea, índice FTS5, fragmentos → (opcional) embeddings y enriquecimiento con IA.
- **Búsqueda**: `search_index` (FTS5, bm25 + snippet) para la paleta Ctrl+K; `chunks_fts` + vectores para RAG.
- **RAG híbrido** (`ai/rag.ts`): fusión por rango recíproco de FTS5, coincidencias de título, coseno de embeddings, vecinos del grafo y recencia; máx. 2 fragmentos por documento y 12 000 caracteres. Filtra privacidad antes de recuperar.
- **Asistente** (`ai/assistant.ts`): protocolo de herramientas en texto (bloques ```zinc-tool```). Las de lectura se ejecutan con filtros de privacidad; las de escritura se convierten en propuestas que el usuario confirma.
- **Automatizaciones** (`automations/`): planificador local cada 30 s con recuperación de ejecuciones perdidas (12 h diarias, 2 días semanales), sin solapamientos, presupuesto por automatización y recordatorios de eventos.
- **Grafo** (`ui/graphModel.ts` + `ui/views/Graph.tsx`): Graphology + sigma 4 (WebGL) + ForceAtlas2 en un Web Worker; Louvain para comunidades; posiciones y nodos fijados en `graph_positions`.

- **Bóveda Markdown**. Al arrancar, [app.ts](src/app.ts) aplica las migraciones, arranca el planificador e indexa la bóveda. Después agrupa los eventos `vault-changed` en lotes de 300 ms. [vault.ts](src/core/vault.ts) importa notas, tareas, proyectos y objetivos. Los servicios vuelcan los cambios de estas entidades mediante [vaultHook.ts](src/core/vaultHook.ts). El índice local recuerda la ruta, la referencia y el hash de cada archivo. Las notas restringidas quedan fuera de la bóveda.
- **Terminal y equipo de IA**. [Terminal.tsx](src/ui/views/Terminal.tsx) abre pestañas de terminal y lanza Claude Code o Codex por rol mediante [pty.rs](src-tauri/src/pty.rs). Los roles se coordinan con tareas Markdown y un tablero en la bóveda.
- **Sincronización entre equipos**. [sync.ts](src/core/sync.ts) configura Syncthing para compartir la bóveda con dispositivos emparejados de la red local. La sincronización de conversaciones de terminal se habilita aparte. Cada instalación mantiene su propio índice SQLite. Véase [Base de datos](DATABASE.md).

## Interfaz

- Tokens de diseño en `src/ui/styles.css` (`--z-*`), tema oscuro y claro; Tailwind 4 mapea los tokens (`bg-surface`, `text-muted`…).
- Vistas cargadas de forma diferida (`React.lazy`). Panel contextual derecho mediante portal (`RightPanel`).
- Arrastrar y soltar interno con eventos de puntero (`ui/dnd.ts`): en WebView2 el DnD HTML5 no funciona mientras el soltado de archivos nativo está activo.
