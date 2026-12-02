# Base de datos

SQLite (rusqlite con SQLite incluido y FTS5) en `<carpeta de datos>/zinc.db`, modo WAL y claves foráneas activadas. El esquema lo define `src/core/db/migrations.ts`; la versión se guarda en `PRAGMA user_version`.

## Migraciones

- `migrate(db)` aplica en orden las migraciones pendientes, cada una en una transacción junto con el cambio de `user_version`.
- Si la base de datos es más reciente que la aplicación, se rechaza abrirla (no se toca).
- **Nunca edites una migración publicada**: añade una nueva al final del array `MIGRATIONS`.

| Versión | Cambio |
|---|---|
| 1 | Esquema inicial (todas las tablas de abajo) |
| 2 | `messages.restricted`: respuestas basadas en contexto de solo procesamiento local. Las respuestas existentes se marcan como restringidas (cierre seguro) |

## Tablas

| Área | Tablas |
|---|---|
| Ajustes | `settings` (clave → JSON) |
| Biblioteca | `documents`, `document_versions`, `chunks` + `chunks_fts` (FTS5 de contenido externo con disparadores), `search_index` (FTS5 global para Ctrl+K) |
| Organización del conocimiento | `tags`, `taggings` (ref → etiqueta, con `origin`), `collections`, `collection_items`, `entities` (conceptos, personas, asignaturas…), `relations` (src, dst, kind, status `suggested/accepted/rejected`, origin, confidence, justification, evidence_hash; único por src+dst+kind), `graph_positions` |
| Organizador | `tasks`, `task_dependencies`, `task_history`, `events`, `projects`, `project_decisions`, `goals`, `goal_milestones`, `goal_reviews`, `journal_entries` (contenido del usuario y `ai_draft` separados), `inbox_items` |
| IA | `memories` (con estado `proposed/active/disabled/superseded`, caducidad y sustitución), `conversations`, `messages`, `ai_usage` (tokens, coste, latencia, resultado) |
| Automatización e integraciones | `automations`, `automation_runs`, `integrations`, `sync_log`, `external_items` (vínculo origen → documento, `unlinked`) |
| Sistema | `notifications`, `audit_log` (acción, ref, actor `user/ai/automation/system/integration`), `dashboards`, `backups` |

## Convenciones

- Identificadores `TEXT` generados en la aplicación (`uid()`); fechas en ISO 8601 (`nowIso()`); fechas sin hora como `YYYY-MM-DD`.
- Eventos de día completo: `start_at`/`end_at` como fechas, fin exclusivo. Eventos con hora: instantes ISO. La recurrencia es una RRULE (rrule) evaluada en «hora flotante» para no desplazarse con el horario de verano.
- Títulos de notas únicos sin distinguir mayúsculas (índice parcial `kind = 'note'`); `createDoc` busca un título libre («Nota (2)»).
- Los enlaces `[[Título]]` a notas inexistentes se guardan como `missing:Título` y se resuelven al crear la nota.
- Los vectores de embeddings se guardan en `chunks.embedding` como Float32 en base64, junto con `embed_model`.

## Copias de seguridad

`VACUUM INTO` produce una instantánea consistente sin detener la aplicación. Restaurar guarda antes la base actual como `pre-restore-*.db`, cierra la conexión, sustituye el archivo y la reabre. La retención solo borra copias automáticas.
