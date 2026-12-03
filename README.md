# Zinc

[![Descargar Zinc para Windows](https://img.shields.io/badge/Descargar-Zinc%20para%20Windows-2ea44f?style=for-the-badge&logo=windows)](https://github.com/rafaeldb22/Zinc/releases/latest/download/Zinc_x64-setup.exe)

Descarga el instalador, ejecútalo y sigue los pasos (se instala solo para tu usuario, sin permisos de administrador). Windows SmartScreen puede avisar porque el instalador aún no está firmado: pulsa «Más información» → «Ejecutar de todas formas».

Segundo cerebro para Windows con **una terminal de IA dentro**. Estética de Obsidian, en español y local primero.

**[Guía de uso](docs/GUIA.md)**: instalar, terminal IA, equipo de IA, grafo, Inicio, automatizaciones, sincronización y atajos.

![Terminal IA](docs/screenshots/terminal.png)

- **Terminal IA**: una terminal real abierta en tu bóveda donde arrancas **Claude Code** o **Codex** con tu propia suscripción (sin claves de API). La IA guarda sola el conocimiento en notas y crea tareas, proyectos y objetivos, para no tener que releer conversaciones.
- **Bóveda Markdown como Obsidian**: cada nota, tarea, proyecto y objetivo es un archivo `.md` con cabecera YAML. Puedes abrir la misma carpeta con Obsidian.
- **GitHub integrado**: tus repos como en github.com (código, commits, issues, PRs, releases) y un botón para que la IA trabaje en ellos; ves sus cambios en directo y haces commit y push sin salir de Zinc.
- **Equipo de IA**: varias IAs con roles (Coordinador, Programador, Revisor, Organizador), cada una en su pestaña, coordinadas por un tablero en la bóveda. Y un **Organizador de fondo** que coloca solo las notas en el grafo.
- **Grafo de conocimiento** con `[[enlaces]]`, etiquetas, niveles y siete formas (orgánico, círculo, anillos, espiral, galaxias, árbol, cuadrícula).
- **Actividad**: un calendario que muestra lo que se hizo cada día.
- **Sincronización por wifi** entre tus dispositivos con Syncthing incluido (directa, cifrada, sin servidores).
- **Tus chats de IA en todos tus equipos**: opcionalmente sincroniza las conversaciones de Claude Code y Codex por wifi y continúalas en el otro equipo.
- **Actualizaciones automáticas**: Zinc avisa cuando hay una versión nueva en GitHub y se actualiza con un clic.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/notas.png" alt="Nota"><br><sub><b>Notas en Markdown</b> — <code>[[enlaces]]</code> y <code>#etiquetas</code>; cada nota es un <code>.md</code> que también abre Obsidian.</sub></td>
<td width="50%"><img src="docs/screenshots/grafo.png" alt="Grafo"><br><sub><b>Grafo de conocimiento</b> — las notas que crea la IA se enlazan solas.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/tareas.png" alt="Tareas"><br><sub><b>Tareas</b> — con estado, prioridad y fecha; la IA las crea desde la terminal.</sub></td>
<td><img src="docs/screenshots/proyectos.png" alt="Proyectos"><br><sub><b>Proyectos</b> — progreso según sus tareas.</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/screenshots/github.png" alt="GitHub"><br><sub><b>GitHub</b> — la IA cambia el repo desde la terminal y aquí ves cada diff antes de hacer commit y push.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/actividad.png" alt="Actividad"><br><sub><b>Actividad</b> — qué se hizo cada día, sin releer conversaciones.</sub></td>
<td><img src="docs/screenshots/sincronizacion.png" alt="Sincronización"><br><sub><b>Sincronización por wifi</b> — empareja dispositivos con su ID, como SyncTrayzor.</sub></td>
</tr>
</table>

## Requisitos

- Windows 10/11 con WebView2 (incluido en Windows 11).
- Para la terminal IA: [Claude Code](https://claude.com/claude-code) (`claude`) o Codex (`codex`) instalados.
- Para desarrollar: Node.js ≥ 22 (las pruebas usan `node:sqlite`, probado con Node 26), Rust estable (MSVC) y Visual Studio Build Tools 2022 (C++).

## Comandos

```bash
npm install            # dependencias
npm run tauri dev      # aplicación en modo desarrollo
npm run typecheck      # TypeScript estricto
npm test               # pruebas (Vitest, SQLite real en memoria)
cd src-tauri && cargo test   # pruebas del backend Rust
npm run tauri build    # instalador NSIS en src-tauri/target/release/bundle/nsis/
```

Antes de compilar, descarga Syncthing (no está en el repositorio) en `src-tauri/binaries/syncthing.exe`: `syncthing.exe` del zip `syncthing-windows-amd64` de https://github.com/syncthing/syncthing/releases (comprueba el SHA-256 con `sha256sum.txt.asc`). Para publicar actualizaciones, compila con `TAURI_SIGNING_PRIVATE_KEY` apuntando a la clave privada del actualizador (fuera del repo) y sube a la release el instalador como `Zinc_x64-setup.exe` y `latest.json`.

## Dónde están los datos

Por defecto en `%APPDATA%\app.zinc.desktop\`: la bóveda en `vault/` (la fuente de verdad), el índice `zinc.db`, archivos importados en `files/`, copias en `backups/` y la configuración de Syncthing en `syncthing/`. Se puede cambiar en Configuración → Datos y copias. Las claves API se guardan en el Administrador de credenciales de Windows, nunca en la base de datos ni en el repositorio.

## Documentación

| Documento | Contenido |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Capas, flujo de datos, decisiones |
| [DATABASE.md](DATABASE.md) | Esquema SQLite y migraciones |
| [AI_PROVIDERS.md](AI_PROVIDERS.md) | Proveedores, enrutador, modos, presupuesto, privacidad |
| [SECURITY.md](SECURITY.md) | Modelo de amenazas y garantías |
| [ROADMAP.md](ROADMAP.md) | Fases y pendientes |
| [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) | Estado real, pruebas y bloqueos |
| [CHANGELOG.md](CHANGELOG.md) | Cambios |
| [CLAUDE.md](CLAUDE.md) | Guía para continuar el desarrollo con un agente |
