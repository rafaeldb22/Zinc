# Guía para agentes (Zinc)

Lee antes: ARCHITECTURE.md, ROADMAP.md, DEVELOPMENT_STATUS.md. Guía de uso para personas: docs/GUIA.md (actualízala si cambias algo visible). Continúa desde la última fase pendiente; no reinicies el proyecto. Al terminar una sesión, actualiza DEVELOPMENT_STATUS.md con el progreso **real** (comandos ejecutados y resultados).

## Comandos

```bash
npm run typecheck                         # tsc (TypeScript 7 / tsgo): sin baseUrl, paths con "./"
npm test                                  # Vitest; usa node:sqlite (Node ≥ 22)
export PATH="$HOME/.cargo/bin:$PATH"; (cd src-tauri && cargo test)
npm run build                             # frontend
npx tauri build                           # instalador NSIS
```

## Reglas del proyecto

- Interfaz en español; textos visibles en castellano. Iconos Lucide, nunca emojis como iconos.
- Colores solo mediante tokens (`--z-*` en `src/ui/styles.css`, clases `bg-surface`, `text-muted`, `border-line`…).
- Ningún botón decorativo: si algo no funciona aún, muéstralo como «No disponible» con explicación.
- Lógica de dominio en `src/core` (servicios + migraciones). El backend Rust solo expone primitivas seguras.
- Nuevas columnas/tablas ⇒ nueva migración al final de `MIGRATIONS`; nunca edites una existente.
- Cada servicio que escribe emite su tema en `bus`; las vistas leen con `useData(load, topics, deps)`.
- Arrastrar y soltar interno con `ui/dnd.ts` (eventos de puntero), no con DnD HTML5.
- Lógica no trivial ⇒ prueba en `tests/` con `freshDb()`.

## Seguridad (no negociable)

- Nunca guardes secretos en el repositorio, registros o prompts; claves solo vía `secret_set`.
- No hagas llamadas a APIs de pago para desarrollar o probar; las pruebas usan `fakePlatform`.
- No uses nombres de modelos fijos en el código; se obtienen del proveedor.
- El presupuesto de pago empieza en 0; no lo cambies por defecto.
- Respeta la privacidad: `excluded` nunca llega a ningún modelo; `local_only` solo a Ollama.
- No escribas en carpetas externas. La bóveda (`vault/`) es la fuente de verdad: los servicios vuelcan a `.md` mediante `core/vaultHook.ts`; nunca escribas en SQLite algo que no tenga su archivo.
- No subas el repositorio a servicios externos sin autorización.
- Operaciones destructivas en la UI ⇒ `confirmDialog`.
- No borres pruebas para que pase la compilación; no inventes resultados.

## Mapa rápido

- `src-tauri/src/`: `db.rs`, `files.rs`, `access.rs`, `ai.rs`, `secrets.rs`, `vault.rs`, `pty.rs`, `sync.rs`, `github.rs`, `lib.rs`.
- `src/core/services/`: documentos, etiquetas/colecciones, relaciones, grafo, búsqueda, tareas, eventos, recurrencia, proyectos, objetivos, personal (memoria, bandeja, notificaciones, entidades), actividad, paneles, ajustes, auditoría.
- `src/ai/`: types, providers, router, budget, client (`runAI`), rag, assistant (`ask`, `applyProposal`), enrich, conversations.
- `src/automations/`: engine (planificador, recordatorios), handlers, organize (Organizador de fondo: coloca notas sin `nivel:` en el grafo).
- `src/integrations/connectors.ts`: carpetas, Obsidian, GitHub.
- `src/core/vault.ts` + `frontmatter.ts`: bóveda ↔ índice. `src/core/sync.ts` + `src-tauri/src/sync.rs`: Syncthing. `src-tauri/src/pty.rs` + `ui/views/Terminal.tsx`: terminal IA (pestañas, Equipo de IA, modelos de Codex, límites de uso con `statusline.js`). `ui/titlebar.tsx`: barra de título y actualizador.
- `src/ui/`: App, shell, kit, store, hooks, Editor, graphModel, dnd, importer, refs, views/*.
