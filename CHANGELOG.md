# Cambios

## 0.3.0 · 2026-12-02

### Añadido
- **GitHub dentro de Zinc**: tus repositorios (también los privados) con tu sesión de GitHub CLI o un token guardado en el Administrador de credenciales. Código con README, commits con su diff, issues (y crear nuevas), pull requests y releases.
- **Trabajar con IA en un repo**: clona el repositorio (o usa la copia que ya tengas) y abre la terminal allí con Claude Code, que sigue teniendo acceso a la bóveda y a su `CLAUDE.md`. La pestaña «Cambios» muestra en directo lo que cambia la IA, con botones Commit, Push y Pull.
- El logo y el nombre de la barra superior se mueven en una ola lenta, como el título de Oganesson.

### Arreglado
- Codex no arrancaba en la terminal: Windows bloquea por defecto los scripts de PowerShell con los que npm instala Codex. La terminal de Zinc ahora los permite solo para sí misma (RemoteSigned), sin cambiar la configuración del sistema.

## 0.2.1 · 2026-12-02

### Seguridad
- Las notas confidenciales, solo locales o excluidas ya no se guardan en la bóveda, así que ni la IA de la terminal las lee ni se sincronizan a otros dispositivos. Si una nota pasa a uno de esos niveles, se borra su archivo (la nota sigue en Zinc).

## 0.2.0 · 2026-12-02

### Añadido
- **Terminal IA**: terminal real (ConPTY + xterm.js) abierta en la bóveda que lanza Claude Code o Codex con la suscripción del usuario; selector de herramienta y modelo.
- **Bóveda Markdown** como fuente de verdad (como Obsidian): notas, tareas, proyectos y objetivos son archivos `.md` con cabecera YAML; SQLite pasa a ser un índice. Vigilante de archivos: lo que escribe la IA aparece al instante. `CLAUDE.md` y `AGENTS.md` en la bóveda enseñan a la IA a guardar conocimiento y crear tareas, proyectos y objetivos.
- **Sincronización por wifi** con Syncthing incluido: solo red local, solo la bóveda, papelera de versiones de 14 días. Emparejado en Configuración → Sincronización.
- **Actualizaciones automáticas** desde GitHub Releases con aviso y botón «Actualizar».
- **Actividad**: el calendario muestra lo hecho cada día.
- Estética de Obsidian, barra de título y animaciones de Oganesson, logo nuevo.

### Quitado
- Diario, integración con Oganesson, calendario como agenda y suscripciones ICS.

## 0.1.0 · sin publicar

### Añadido
- Backend Tauri 2: SQLite (WAL, FTS5), almacén de archivos por contenido, copias VACUUM INTO, proxy de IA con claves en Windows Credential Manager, lista blanca de rutas, bandeja del sistema e instancia única.
- Servicios de dominio: documentos con versiones, enlaces wiki, etiquetas, colecciones, relaciones con sugerencias, grafo, búsqueda, tareas, eventos con recurrencia e ICS, proyectos, objetivos, diario, memoria, bandeja, notificaciones, auditoría, paneles.
- Capa de IA: Gemini, Anthropic, OpenAI y Ollama; enrutador con 4 modos; presupuesto que empieza en 0; RAG híbrido; asistente con herramientas y confirmación; conversaciones persistentes; enriquecimiento.
- Automatizaciones locales (8) con recuperación y recordatorios de eventos.
- Integraciones: Oganesson (manifiesto), carpetas locales, Obsidian, ICS por URL, GitHub público.
- Interfaz completa: inicio con widgets, bandeja, segundo cerebro, grafo (sigma 4 + ForceAtlas2), biblioteca, notas (CodeMirror), calendario, tareas, proyectos, objetivos, diario, asistente, automatizaciones, integraciones, estadísticas, configuración y asistente de primer arranque. Temas oscuro y claro.
- Documentación del proyecto.

### Seguridad
- Endurecimiento de rutas (`..`, canonicalización estricta), SSRF (IP no públicas, resolvedor DNS filtrado, redirecciones revalidadas), filtros de privacidad en herramientas, grafo, automatizaciones e historial del chat (migración v2 con cierre seguro).
