# Base de datos

SQLite (rusqlite con SQLite incluido y FTS5) en `<carpeta de datos>/zinc.db`, modo WAL y claves foráneas activadas. El esquema lo define `src/core/db/migrations.ts`; la versión se guarda en `PRAGMA user_version`.

## Migraciones

- `migrate(db)` aplica en orden las migraciones pendientes, cada una en una transacción junto con el cambio de `user_version`.
- Si la base de datos es más reciente que la aplicación, se rechaza abrirla (no se toca).
- **Nunca edites una migración publicada**: añade una nueva al final del array `MIGRATIONS`.

| Versión | Cambio |
|---|---|
| 1 | Esquema inicial de la aplicación y sus índices FTS5 |
| 2 | `messages.restricted`: respuestas basadas en contexto de solo procesamiento local. Las respuestas existentes con rol `assistant` se marcan como restringidas (cierre seguro) |
| 3 | Vínculo a la bóveda: columnas `path` opcionales en `documents`, `tasks`, `projects` y `goals`. Crea `vault_files` y el índice `vault_files_ref` sobre `ref`. |

## Tablas

| Área | Tablas |
|---|---|
| Ajustes | `settings` (clave → JSON) |
| Biblioteca | `documents`, `document_versions`, `chunks` + `chunks_fts` (FTS5 de contenido externo con disparadores), `search_index` (FTS5 global para Ctrl+K) |
| Organización del conocimiento | `tags`, `taggings` (ref → etiqueta, con `origin`), `collections`, `collection_items`, `entities` (conceptos, personas, asignaturas…), `relations` (src, dst, kind, status `suggested/accepted/rejected`, origin, confidence, justification, evidence_hash; único por src+dst+kind), `graph_positions` |
| Organizador | `tasks`, `task_dependencies`, `task_history`, `events`, `projects`, `project_decisions`, `goals`, `goal_milestones`, `goal_reviews`, `journal_entries` (contenido del usuario y `ai_draft` separados), `inbox_items` |
| IA | `memories` (con estado `proposed/active/disabled/superseded`, caducidad y sustitución), `conversations`, `messages`, `ai_usage` (tokens, coste, latencia, resultado) |
| Automatización e integraciones | `automations`, `automation_runs`, `integrations`, `sync_log`, `external_items` (vínculo origen → documento, `unlinked`) |
| Bóveda | `vault_files` (`path` como clave primaria sin distinguir mayúsculas, `hash` del último contenido sincronizado y `ref` de la entidad) |
| Sistema | `notifications`, `audit_log` (acción, ref, actor `user/ai/automation/system/integration`), `dashboards`, `backups` |

## Bóveda e índice local

La bóveda Markdown es la fuente de verdad para las notas, tareas, proyectos y objetivos vinculados. [vault.ts](src/core/vault.ts) importa esos archivos a SQLite y registra su hash para evitar reprocesar contenido idéntico. SQLite también conserva datos locales de la aplicación, como el historial de automatizaciones y los ajustes.

## Sincronización entre PCs

Opción A: copia completa de `zinc.db` (los ids quedan idénticos en ambos equipos). Las notas viajan aparte como `.md` por la carpeta `zinc-vault`; `zinc-files` lleva la biblioteca (por contenido, sin conflictos) y `zinc-state` las instantáneas (`<dispositivo>.db` + manifiesto `.json` con `gen`, `schemaVersion`, `sha256`, `since`). En disco, `Paths::sync()` es `<datos>/sync/`.

- **Clasificación** ([stateSync.ts](src/core/stateSync.ts), `TABLE_CLASS`): `data` (datos solo de la base: cuentan para la huella), `vault` (se reconstruyen desde los `.md`) y `log` (historiales y cachés que cambian solos). Una prueba falla si una migración añade una tabla sin clasificar.
- **Huella** (`fingerprint`): hash independiente del orden de las filas `data`, con consultas acotadas (`FP_SQL`) para las tablas que la bóveda o el trabajo en segundo plano también escriben (notas de bóveda, etiquetas en línea, relaciones no manuales, nodos sin fijar, última ejecución, eventos importados).
- **Ajustes locales** (`LOCAL_KEYS` / `isLocalKey`): `terminal.keepAwake`, `automations.resident`, `onboarding.done` y `sync.*`, `ai.embedModels.*`, `reminded.*`. No cuentan como novedad y se restituyen tras importar. `seen.*` y `migrated.*` viajan pero tampoco cuentan.
- **`sync.state`** (local): `gen`, `lastFp`, `imported` por dispositivo, `lastSyncAt`, `since`.
- **`sync.principal`** (local, booleano, por defecto `true`): solo el PC principal ejecuta automatizaciones. Si el usuario no eligió, tras la primera importación queda principal quien publicó antes (`since`).
- **Decisión** (`decide`): sin novedades remotas, exporta si cambió; con novedades remotas importa si no cambió, y si cambió hay conflicto que se resuelve eligiendo equipo (el perdedor queda en `backups/pre-restore-*.db`).
- **Cerrojo**: `exclusive()` encadena exportar, importar y «conservar el mío»; `whenIdle`/`isImporting` lo exponen para el cierre.
- **Rust** ([files.rs](src-tauri/src/files.rs)): `state_export` (`VACUUM INTO` a un temporal y renombrado atómico, que Syncthing ignora) y `state_import`, que llama a `replace_db`: copia la instantánea a `zinc.db.incoming`, comprueba integridad y sha256, guarda la base actual como `pre-restore-<etiqueta>.db`, cierra la conexión, borra `-wal`/`-shm`, renombra y reabre. Rechaza un esquema más nuevo que el de la app. Tras importar, la app se recarga (migraciones y escaneo de la bóveda al arrancar).
- **Syncthing** ([sync.ts](src/core/sync.ts)): `configureSync` comparte `zinc-vault`, `zinc-files` y `zinc-state` con los dispositivos emparejados; `configureIfPaired` lo repite al arrancar solo si hay pareja; `waitIdle` espera a que no queden archivos por llegar antes de importar (si no, el escaneo borraría filas cuyo `.md` no ha llegado).

Automatizaciones: el horario `daily` admite `night: true` («solo de noche»): si Zinc estaba cerrado a su hora, no se recupera al abrir (se registra como omitida). La migración `migrated.evening_night` lo activó en el resumen nocturno.

## Convenciones

- Identificadores `TEXT` generados en la aplicación (`uid()`); fechas en ISO 8601 (`nowIso()`); fechas sin hora como `YYYY-MM-DD`.
- Eventos de día completo: `start_at`/`end_at` como fechas, fin exclusivo. Eventos con hora: instantes ISO. La recurrencia es una RRULE (rrule) evaluada en «hora flotante» para no desplazarse con el horario de verano.
- Títulos de notas únicos sin distinguir mayúsculas (índice parcial `kind = 'note'`); `createDoc` busca un título libre («Nota (2)»).
- Los enlaces `[[Título]]` a notas inexistentes se guardan como `missing:Título` y se resuelven al crear la nota.
- Los vectores de embeddings se guardan en `chunks.embedding` como Float32 en base64, junto con `embed_model`.

## Copias de seguridad

`VACUUM INTO` produce una instantánea consistente sin detener la aplicación. Restaurar guarda antes la base actual como `pre-restore-*.db`, cierra la conexión, sustituye el archivo y la reabre. La retención solo borra copias automáticas.
