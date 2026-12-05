# Hoja de ruta

Estado: ✅ hecho · 🟡 parcial · ⏳ pendiente · ⛔ bloqueado (necesita algo del propietario)

## Fase 1 · Fundamentos ✅
Tauri 2 + React + TypeScript estricto, SQLite con FTS5 y migraciones, tokens de diseño (oscuro y claro), shell (barra lateral, Ctrl+K, paleta, notificaciones, panel contextual, pestañas, atrás/adelante, captura rápida, atajos), bandeja del sistema, instancia única, asistente de primer arranque, copias de seguridad y exportaciones.

## Fase 2 · Organización ✅
Tareas (lista, tablero, subtareas, dependencias con detección de ciclos, recurrencia, historial), calendario (día, semana, mes, agenda, arrastrar, recurrencia, conflictos, avisos, ICS), proyectos (estadísticas, decisiones, cronología, GitHub público), objetivos (hitos, revisiones, progreso verificable), diario, bandeja de entrada con arrastrar a destino, panel de inicio con widgets.

## Fase 3 · Segundo cerebro ✅
Importación (Markdown, texto, código, PDF, DOCX, imágenes y audio con metadatos), editor con `[[enlaces]]`, autocompletado y etiquetas, enlaces entrantes, versiones, carpetas, colecciones, privacidad por documento, grafo interactivo (filtros, grupos, visualización, fuerzas, grafo local por profundidad, comunidades, fijar nodos, pantalla completa, posiciones guardadas), relaciones sugeridas con aceptar/rechazar, cabos sueltos.

## Fase 4 · IA ✅ (sin probar contra APIs reales)
Adaptadores Gemini, Anthropic, OpenAI y Ollama; enrutador con 4 modos; presupuesto que empieza en 0; registro de uso; RAG híbrido con fuentes; memoria estructurada; asistente con herramientas y confirmación; streaming; enriquecimiento de documentos; borradores de diario.

## Fase 5 · Integraciones 🟡
✅ Oganesson (carpeta + manifiesto), carpetas locales, Obsidian, calendario ICS por URL, GitHub público por proyecto.
⛔ Google Calendar API, Gmail y Google Drive: necesitan un cliente OAuth propio (ver DEVELOPMENT_STATUS.md).
✅ GitHub privado con token (0.3.0).

## Fase 6 · Automatizaciones ✅
Planificador local con recuperación, 8 automatizaciones (resúmenes matutino, nocturno y semanal, organización documental, detección de tareas, mantenimiento de memoria, copia de seguridad, sincronización), presupuesto por automatización, historial y residencia en bandeja.

## Fase 7 · Calidad 🟡
✅ Pruebas unitarias e integración (Vitest + SQLite real, 116 pruebas; Rust, 22) y clippy limpio con `-D warnings`.
⏳ Pruebas E2E con Playwright contra la app empaquetada (requiere tauri-driver/WebDriver para WebView2).
⏳ Revisión de accesibilidad completa con lector de pantalla.
✅ Firma del instalador NSIS verificada en la 0.7.3.

## Hitos publicados

- **0.5.0** · Navegación entre Inicio y Notas, ventana maximizada, temas y controles de terminal, arranque de Codex y jerarquía del grafo.
- **0.6.0** · Imágenes incrustadas en notas, con vista previa y nodos de imagen en el grafo.
- **0.7.0** · Pestañas de terminal, selector de modelos de Codex, nuevas disposiciones del grafo y widgets «Te toca a ti» y «Tokens de IA».
- **0.7.1** · Equipo de IA, Organizador de fondo y límites de suscripción en Inicio.
- **0.7.2** · Protección de notas excluidas o locales en el Organizador y ejecución segura de la barra de estado de Claude.
- **0.7.3** · Diálogo del Equipo de IA centrado y desplazable. La comprobación visual en la app instalada está pendiente.

Consulta el [historial de cambios](CHANGELOG.md) para ver el detalle de cada versión.

## Sin publicar (2026-12-05)

- Tema Astrocortex en oscuro, que sustituye al aspecto anterior (fase 1 del plan Astrocortex).
- Equipos de IA con Agent Teams en proceso y psmux, buzón con el CLI `zinc-equipo` y panel en la terminal; se eliminó el tablero de la bóveda.
- Mantener Windows despierto mientras una IA trabaja (interruptor en Ajustes).
- Límites de suscripción en el pie de cada terminal.
- Separación de nodos del grafo y etiquetas sin solapes.
- Sincronización completa entre PCs (opción A): copia de `zinc.db` con avance directo por huella y conflicto resuelto eligiendo equipo, exportación al cerrar (máx. 6 s, corte a los 8 s) y cada 15 min, botón para importar y automatizaciones solo en el PC principal.
- Buzón fase 2: hooks `Stop` y `TeammateIdle`, `notify` de Codex y `zinc-equipo estado libre --hook` avisan de que un miembro está libre.
- Automatizaciones: al abrir solo se recupera la ejecución de hoy y el resumen nocturno es «solo de noche».

## Trabajo por definir

- Fases 2 a 5 de Astrocortex (grafo 3D, diario con ánimo, orbe del asistente, voz), a decidir tras ver la fase 1.
- Integración de funcionalidades de Oganesson.
- Migración de los datos de IA desde Oganesson.
- Inventario de skills instalados por tipo de tarea y sincronización de skills.

## Ideas posteriores
OCR de imágenes y PDF escaneados (con modelo local), transcripción de audio local, i18n a otros idiomas, plantillas de notas, vista de lienzo.
