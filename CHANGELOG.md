# Cambios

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
