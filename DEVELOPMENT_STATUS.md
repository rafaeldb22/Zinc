# Estado del desarrollo

## Reparto entre roles (buzón, fase 3)

- Las IAs del equipo se escriben con `zinc-equipo enviar` (buzón JSONL en `.zinc/equipo/<id>/`). Cuando el destinatario avisa «libre» (hook Stop/TeammateIdle de Claude, `notify` de Codex), Zinc le escribe el mensaje en su panel psmux (`team_deliver`): un mensaje por turno, sin repetir y sin sondeo (`src/core/teamDispatch.ts`).
- Reciben así el Coordinador (panel 0) y, en equipos solo-Codex, cada trabajador en su panel. Los compañeros Claude in-process reciben del líder por SendMessage.
- Sustituye al reparto por app-server de 0.7.5 (borrado). Prueba Banana real superada el 2026-12-05 con Codex y con un Coordinador Claude.

## Ajustes de interfaz del 2026-12-03

- Centrado horizontal del panel de Segundo cerebro, incluida la vista sin sugerencias.
- Ctrl+Tab y Ctrl+Mayús+Tab cambian entre pestañas de terminal.
- El desplazamiento con dos dedos mueve el grafo. El pellizco y Ctrl+rueda acercan o alejan.
- Verificado: 87 pruebas de Vitest, compilación TypeScript/Vite y git diff --check. Pendientes las pruebas en la app de escritorio con dos anchos de ventana, foco en la terminal y un touchpad físico.

## Documentación del 2026-12-03

- Actualizados `ARCHITECTURE.md` y `DATABASE.md` según el código de la bóveda, terminal, sincronización y migraciones.
- Comprobados los enlaces relativos de arquitectura y las migraciones 1 a 3 en SQLite en memoria con `node:sqlite`. Verificados el inventario de tablas y los cambios de la migración 3.

## 0.7.3 (2026-12-03)

- El equipo de IA se abre en un diálogo centrado dentro de Zinc, con desplazamiento en ventanas bajas.
- Verificado: 87 pruebas Vitest, TypeScript, Vite e instalador NSIS firmado. Pendiente la comprobacion visual en la app instalada.

## 0.6.0 (2026-12-03)

- Imágenes en notas (`Adjuntos/` de la bóveda, `![[foto.png]]`, pegar con Ctrl+V o botón) y como nodos «Imagen» en el grafo.
- Verificado: `npm run typecheck` sin errores, 82/82 pruebas Vitest, `cargo test` 10/10 (nueva prueba de rutas de adjuntos), `vite build` y `npx tauri build` (instalador NSIS firmado) correctos.
- Sin probar a mano en la app: pegar/insertar imágenes, vista previa y miniatura en el grafo.

## 0.5.0 (2026-12-03)

- Grafo por niveles (`nivel:`), nombres cortos (`corto:`), etiquetas que se ocultan si se pisan, temas de terminal, botones de icono, Codex con `--no-daemon`, Zinc maximizado al abrir.
- Verificado (según el registro del plan en la bóveda): typecheck limpio, 81/81 pruebas Vitest, `vite build` correcto.
- Sin probar a mano: temas de terminal y Codex arreglado en la app instalada.

## 0.4.0 (2026-12-02)

- Conversaciones de Claude Code/Codex entre equipos, selector de modelo, grafo con formas, zoom con touchpad, aviso de actualizaciones.
- Verificado: typecheck y 77/77 pruebas Vitest.

## 0.3.0 (2026-12-02)

- Verificado: typecheck, 74 pruebas Vitest, 9 pruebas Rust. Probado a mano con una copia de prueba: lista de repos (privados incluidos), detección de copias locales, código, diff en «Cambios», commits, y «Trabajar con IA» abriendo Claude Code en el repo con `--add-dir` a la bóveda.
- Sin probar a mano: commit/push/pull desde los botones (usan git normal), crear issues, iniciar sesión con token pegado.

## 0.2.0 (2026-12-02)

- Verificado: `npm run typecheck`, 70 pruebas Vitest, 7 pruebas Rust, instalador NSIS firmado para el actualizador.
- Probado a mano en Windows 11: terminal IA con Claude Code (suscripción), bóveda `.md` ↔ índice, actividad, ajustes de sincronización con Syncthing incluido; Syncthing se cierra con Zinc incluso al forzar el cierre (Job Object).
- Sin probar: sincronización real entre dos equipos, Codex, actualización 0.2 → 0.3 (la primera actualización automática llegará con la siguiente versión).

_Última actualización: 2026-12-02_

## Resumen

Las fases 1–4 y 6 están implementadas de extremo a extremo (backend, servicios, interfaz). La fase 5 (integraciones) está hecha salvo las que requieren OAuth de Google. La fase 7 (calidad) tiene pruebas unitarias e integración. Faltan las E2E sobre la app empaquetada.

## Verificación real en esta sesión

| Comando | Resultado |
|---|---|
| `npm run typecheck` | sin errores |
| `npm test` | 61 pruebas superadas (8 archivos) |
| `cd src-tauri && cargo test` | 5 pruebas superadas |
| `npm run build` | compilación correcta (avisos de tamaño de chunk; ver «Mejoras») |
| `npx tauri build` | _ver sección «Empaquetado»_ |

Las pruebas usan SQLite real (`node:sqlite`) con las mismas migraciones que producción y una plataforma simulada. **Ninguna prueba llama a APIs de pago ni usa credenciales reales.**

## Qué cubren las pruebas

- Migraciones (incluida la v2 con cierre seguro), documentos, versiones, enlaces wiki, etiquetas, colecciones, búsqueda FTS5, importación.
- Relaciones sugeridas (rechazos persistentes, no degradar manuales).
- Tareas (recurrencia, dependencias con ciclos, historial), eventos (ICS, conflictos, DST), recordatorios, paneles.
- IA: enrutador, presupuesto (0 por defecto, precio desconocido), streaming, reintentos, privacidad en RAG, herramientas, historial restringido, conversaciones, automatizaciones (`aiSafeData`).
- Integraciones: manifiesto de Oganesson (validación), escaneo, importación, desvincular.
- Grafo: filtros, grafo local por profundidad, grupos, 10 000 nodos y 20 000 aristas con Louvain en < 5 s.
- Rust: lista blanca de rutas (`..`, relativas, carpetas nuevas), SSRF (IPv4 mapeada, NAT64, 6to4, Teredo, CGNAT…), Ollama solo local.

## Bloqueos (necesitan algo del propietario)

| Elemento | Qué falta |
|---|---|
| Google Calendar API, Gmail, Google Drive | Un cliente OAuth de Google Cloud (ID de cliente para app de escritorio) y tu autorización. Alternativas ya disponibles: calendario por URL ICS secreta y carpeta de Drive para escritorio como «Carpeta local». |
| GitHub privado | Un token personal de solo lectura (se guardaría en Credential Manager). |
| Probar proveedores de IA reales | Tus claves API y un presupuesto configurado. El código está probado con respuestas simuladas. |
| Cambio en Oganesson para emitir `zinc-manifest.json` | Autorización explícita para modificar Oganesson (ver OGANESSON_INTEGRATION.md). |
| Firma del instalador | Certificado de firma de código. |

## Limitaciones conocidas

- Imágenes y audio se importan con metadatos; sin OCR ni transcripción (requiere un modelo local).
- Las E2E con Playwright no están montadas: WebView2 necesita `tauri-driver`/WebDriver.
- Mover un evento recurrente desplaza toda la serie (con confirmación); no hay excepciones por ocurrencia.
- El grafo usa colores fijos de la paleta por tipo; los colores de grupos son configurables.

## Mejoras pendientes

- División del bundle principal (`index` ~865 kB, `Notes` ~557 kB por CodeMirror y KaTeX).
- Accesibilidad: revisión con lector de pantalla; el lienzo del grafo tiene alternativa textual parcial (panel de nodo seleccionado y vecinos).

## Siguiente paso recomendado

1. Probar la app empaquetada a mano: importar una carpeta real, crear notas enlazadas y revisar el grafo.
2. Configurar Ollama (modo privado) o una clave con presupuesto bajo y validar el asistente.
3. Montar E2E con `tauri-driver`.

## Documentación · 2026-12-03

- Actualizada la hoja de ruta con los hitos publicados de la 0.5.0 a la 0.7.3 y el trabajo por definir. Contrastada con CHANGELOG.md y el plan de trabajo. Comprobación de diferencias de ROADMAP.md correcta.


## 0.7.6

- Terminales interactivas para todos los roles. Aviso de entregas en el Coordinador y extractos compartidos mediante revisión explícita.
- Verificado con npm test (92 pruebas), git diff --check y npm run tauri -- build --ci con firma. Pendiente comprobar la coordinación con agentes reales en escritorio.

## 0.7.7

El Coordinador asigna el esfuerzo por ficha. El Organizador conserva su función documental. Pasaron 93 pruebas de Vitest en serie, 11 de Rust y la comprobación de TypeScript. Pendiente el recorrido completo en escritorio con agentes reales.


## 0.7.8 · Equipos con paneles

Solo Codex por defecto. Claude usa Agent Teams y conecta con Codex por MCP en los equipos mixtos. Pasaron 94 pruebas de Vitest y la compilación firmada de Tauri. En Windows se verificaron los paneles de psmux, la llegada de un comando a Codex y la negociación MCP con listado de herramientas. La interfaz se probó en Chrome con IPC simulado. Pendientes las pruebas con encargos reales y las aprobaciones nativas de los trabajadores.

## 2026-12-05 · Sin publicar

Tema Astrocortex (oscuro), mantener activo, buzón del equipo, límites en el pie de la terminal, separación de nodos del grafo y automatizaciones «solo de noche». Vitest 103 pruebas, tsc y vite build correctos. La interfaz se probó en Chrome con IPC simulado. Pendiente en escritorio con agentes reales: awake.rs con la pantalla apagada, el CLI `zinc-equipo` entre agentes, los límites con datos reales y el tema claro, cuya paleta no se ha rediseñado.

## 2026-12-05 · Sincronización y avisos de libre

Sincronización entre PCs (opción A) y buzón fase 2. Verificado: 116 pruebas de Vitest, 22 de Rust y clippy limpio con `-D warnings`. Pendiente en escritorio: la sincronización con dos PCs reales (exportar, importar, conflicto, cierre con exportación) y los avisos de libre en un equipo real (hooks `Stop`/`TeammateIdle` y `notify` de Codex con `zinc-equipo` junto a `zinc.exe`).
