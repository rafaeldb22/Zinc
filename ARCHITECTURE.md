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
│ pty.rs     terminales PTY nativas; ai_limits (límites de suscripción de Claude y Codex)
│ awake.rs   mantiene Windows despierto mientras una terminal de IA trabaja
│ buzon.rs   buzón del equipo de IA (JSONL en la bóveda); CLI zinc-equipo en src/bin
│ team.rs    buzón para la vista y entrega en paneles psmux (despachador)
│ sync.rs    gestión del proceso y API local de Syncthing
│            (files.rs: state_export/state_import, instantáneas de zinc.db)
│ lib.rs     bandeja, instancia única, cierre a bandeja, cierre con exportación, drag&drop   │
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
- **Automatizaciones** (`automations/`): planificador local cada 30 s con recuperación de ejecuciones perdidas al arrancar (de las diarias solo la de hoy, y no si la marca `night` la limita a su hora; 2 días las semanales), sin solapamientos, presupuesto por automatización y recordatorios de eventos.
- **Grafo** (`ui/graphModel.ts` + `ui/views/Graph.tsx`): Graphology + sigma 4 (WebGL) + ForceAtlas2 en un Web Worker; Louvain para comunidades; posiciones y nodos fijados en `graph_positions`. `separateNodes` aparta los círculos que se solapan y `hiddenLabels` oculta los nombres que pisarían a otro.

- **Bóveda Markdown**. Al arrancar, [app.ts](src/app.ts) aplica las migraciones, arranca el planificador e indexa la bóveda. Después agrupa los eventos `vault-changed` en lotes de 300 ms. [vault.ts](src/core/vault.ts) importa notas, tareas, proyectos y objetivos. Los servicios vuelcan los cambios de estas entidades mediante [vaultHook.ts](src/core/vaultHook.ts). El índice local recuerda la ruta, la referencia y el hash de cada archivo. Las notas restringidas quedan fuera de la bóveda.
- **Terminal y equipo de IA**. [Terminal.tsx](src/ui/views/Terminal.tsx) abre pestañas de terminal y lanza Claude Code o Codex mediante [pty.rs](src-tauri/src/pty.rs). Un equipo es una sesión de psmux (`new-session -e` pasa `ZINC_EQUIPO`, `ZINC_BOVEDA` y `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS`, porque un servidor psmux ya iniciado conserva su entorno antiguo). El Coordinador usa Agent Teams en proceso (`--teammate-mode in-process`) con `--strict-mcp-config`; en equipos mixtos recibe el MCP de Codex. Los roles se coordinan con fichas Markdown en `Tareas/`; ya no hay tablero en la bóveda.
- **Buzón del equipo**. Las IAs escriben y leen mensajes (encargo, entrega, pregunta, respuesta; hasta 300 caracteres) con el CLI `zinc-equipo` ([buzon.rs](src-tauri/src/buzon.rs), [zinc-equipo.rs](src-tauri/src/bin/zinc-equipo.rs)), sin MCP. Cada equipo tiene un JSONL de solo añadir en `.zinc/equipo/<id>/buzon.jsonl`. Zinc lo muestra en el panel `TeamMailbox` de la terminal.
- **Buzón, fase 2 (avisos de libre)**. Cuando un miembro termina su turno se escribe `zinc-equipo estado libre --hook` en el buzón. Claude: los hooks `Stop` (Coordinador) y `TeammateIdle` (el rol sale de `teammate_name`) de `claude-equipo-settings.json`, que `pty.rs` genera junto a `claude-settings.json`. Codex: `notify` con `ZINC_CODEX_NOTIFY`. Cada panel de trabajador lleva su `ZINC_ROL`. El binario `zinc-equipo` va junto a `zinc.exe`; en desarrollo hay que compilarlo con `cargo build --bins`, y si falta el panel avisa de que los avisos están desactivados.
- **Mantener activo**. [awake.rs](src-tauri/src/awake.rs) pide a Windows que no se suspenda por inactividad (`PowerCreateRequest`) mientras algún proceso de terminal esté vivo y haya escrito en los últimos 5 minutos. No cubre cerrar la tapa. Se activa con `terminal.keepAwake` (Ajustes) y se aplica al arrancar.
- **Límites de suscripción**. `ai_limits` (pty.rs) devuelve el uso de las ventanas de 5 horas y semanal: Claude lo informa a la barra de estado de Zinc y Codex lo escribe en sus registros de sesión. [aiLimits.ts](src/ui/aiLimits.ts) es la fuente única para el widget «Uso de IA» de Inicio y para el pie de cada terminal.
- **Sincronización entre PCs**. [sync.ts](src/core/sync.ts) configura Syncthing (`zinc-vault`, `zinc-files`, `zinc-state`) con los dispositivos emparejados de la red local; las conversaciones de terminal se habilitan aparte. Además, [stateSync.ts](src/core/stateSync.ts) implementa la opción A: cada PC publica una copia completa de `zinc.db` y el otro la restaura. Avance directo si solo uno cambió (por huella de los datos propios de la base); si ambos cambiaron, el usuario elige equipo y la base descartada queda en `backups/pre-restore-*.db`. Se exporta solo si hay cambios, al cerrar y cada 15 min; importar es manual (botón «Sincronizar ahora», que espera a que Syncthing termine). Automatizaciones con dos PC: las de intervalo (organizador) solo en el principal (`sync.principal`); copia, integraciones y organización documental, en cada PC; resúmenes, revisión semanal, detección de tareas y mantenimiento de memoria se hacen una vez entre los dos: el principal a su hora y el otro espera 10 min (`GRACE_MS`) y, si el principal no lo hizo, lo ejecuta; el resultado viaja en `runs-<equipo>.json` (el «ledger» de `sync.ts`) y el otro PC lo muestra con su aviso. Cierre: Rust emite `zinc-closing`, el frontend exporta (máx. 6 s) y llama a `quit_app`; si no responde, `lib.rs` sale a los 8 s. Véase [Base de datos](DATABASE.md).

## Interfaz

- Tokens de diseño en `src/ui/styles.css` (`--z-*`). El tema oscuro es Astrocortex: negro, bordes translúcidos, acento blanco, barra lateral y panel derecho flotantes y botones en píldora; `--z-border-control` da 3:1 a los controles. El claro conserva la paleta anterior. Tailwind 4 mapea los tokens (`bg-surface`, `text-muted`…).
- Vistas cargadas de forma diferida (`React.lazy`). Panel contextual derecho mediante portal (`RightPanel`).
- Arrastrar y soltar interno con eventos de puntero (`ui/dnd.ts`): en WebView2 el DnD HTML5 no funciona mientras el soltado de archivos nativo está activo.
