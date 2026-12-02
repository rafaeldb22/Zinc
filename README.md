# Zinc

[![Descargar Zinc para Windows](https://img.shields.io/badge/Descargar-Zinc%20para%20Windows-2ea44f?style=for-the-badge&logo=windows)](https://github.com/rafaeldb22/Zinc/releases/latest/download/Zinc_x64-setup.exe)

Descarga el instalador, ejecútalo y sigue los pasos (se instala solo para tu usuario, sin permisos de administrador). Windows SmartScreen puede avisar porque el instalador aún no está firmado: pulsa «Más información» → «Ejecutar de todas formas».

Sistema operativo personal y segundo cerebro para Windows 11. Aplicación de escritorio **local primero**, de un solo usuario y en español.

Notas en Markdown con `[[enlaces]]`, biblioteca de documentos (PDF, DOCX, texto, código, imágenes, audio), grafo de conocimiento interactivo, tareas, calendario, proyectos, objetivos, diario, bandeja de entrada, asistente de IA con fuentes citadas, automatizaciones locales e integraciones de solo lectura.

## Requisitos

- Windows 10/11 con WebView2 (incluido en Windows 11).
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

## Dónde están los datos

Por defecto en `%APPDATA%\app.zinc.desktop\` (base de datos `zinc.db`, archivos importados en `files/`, copias en `backups/`). Se puede cambiar en Configuración → Datos y copias. Las claves API se guardan en el Administrador de credenciales de Windows, nunca en la base de datos ni en el repositorio.

## Documentación

| Documento | Contenido |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Capas, flujo de datos, decisiones |
| [DATABASE.md](DATABASE.md) | Esquema SQLite y migraciones |
| [AI_PROVIDERS.md](AI_PROVIDERS.md) | Proveedores, enrutador, modos, presupuesto, privacidad |
| [SECURITY.md](SECURITY.md) | Modelo de amenazas y garantías |
| [OGANESSON_INTEGRATION.md](OGANESSON_INTEGRATION.md) | Formato de intercambio con Oganesson |
| [ROADMAP.md](ROADMAP.md) | Fases y pendientes |
| [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) | Estado real, pruebas y bloqueos |
| [CHANGELOG.md](CHANGELOG.md) | Cambios |
| [CLAUDE.md](CLAUDE.md) | Guía para continuar el desarrollo con un agente |
