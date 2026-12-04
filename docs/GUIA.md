# Guía de uso de Zinc

Zinc es un segundo cerebro para Windows con una terminal de IA dentro. Todo lo que guardas es un archivo Markdown de tu bóveda, y la IA de la terminal (Claude Code o Codex, con tu propia suscripción) escribe en ella sola: notas, tareas, proyectos y objetivos.

- [1. Instalar](#1-instalar)
- [2. La bóveda](#2-la-bóveda)
- [3. Terminal IA](#3-terminal-ia)
- [4. Equipo de IA](#4-equipo-de-ia)
- [5. Cómo guarda la IA el conocimiento](#5-cómo-guarda-la-ia-el-conocimiento)
- [6. Notas](#6-notas)
- [7. Tareas, proyectos y objetivos](#7-tareas-proyectos-y-objetivos)
- [8. Grafo](#8-grafo)
- [9. Inicio](#9-inicio)
- [10. Automatizaciones](#10-automatizaciones)
- [11. GitHub](#11-github)
- [12. Sincronización entre equipos](#12-sincronización-entre-equipos)
- [13. Actualizaciones](#13-actualizaciones)
- [14. Atajos de teclado](#14-atajos-de-teclado)

## 1. Instalar

1. Descarga [`Zinc_x64-setup.exe`](https://github.com/rafaeldb22/Zinc/releases/latest/download/Zinc_x64-setup.exe) y ejecútalo. Se instala solo para tu usuario, sin permisos de administrador.
2. Si Windows SmartScreen avisa: «Más información» → «Ejecutar de todas formas».
3. Para la terminal IA instala al menos una de las dos:
   - **Claude Code**: `npm install -g @anthropic-ai/claude-code` y luego `claude` una vez para iniciar sesión.
   - **Codex**: `npm install -g @openai/codex` y luego `codex` una vez para iniciar sesión.
4. Opcional: **Node.js**, para que Inicio muestre tus límites de uso de Claude Code (ver [Inicio](#9-inicio)).

## 2. La bóveda

La bóveda es una carpeta de archivos `.md`, como en Obsidian. Es la fuente de verdad: lo que escribas en ella, a mano, desde Zinc o con la IA, aparece al momento en la app. Puedes abrir la misma carpeta con Obsidian.

| Carpeta | Qué guarda |
|---|---|
| `Notas/` | Notas libres. |
| `Tareas/` | Una tarea por archivo. |
| `Proyectos/` | Un proyecto por archivo. |
| `Objetivos/` | Un objetivo por archivo. |
| `Adjuntos/` | Imágenes de las notas. |
| `CLAUDE.md` y `AGENTS.md` | Instrucciones para Claude Code y Codex (ver [sección 5](#5-cómo-guarda-la-ia-el-conocimiento)). |

Por defecto vive en `%APPDATA%\app.zinc.desktop\vault\`. Se cambia en Configuración → Datos y copias.

## 3. Terminal IA

Es una terminal real (PowerShell) abierta en la bóveda.

- **Elegir la IA**: Claude Code o Codex, en la barra superior.
- **Modelo**: el botón con el chip. Claude ofrece Opus, Sonnet y Haiku. Los de Codex se leen de tu propio Codex, así que salen los que tengas disponibles. «Otro modelo» acepta cualquier nombre exacto.
- **▶ Iniciar**: escribe `claude` o `codex` con el modelo elegido.
- **Historial**: continúa un chat anterior, también los de tus otros equipos si los sincronizas.
- **Varias terminales**: «+» en la barra de pestañas abre otra, cada una con su propio shell. Pueden ir a la vez, por ejemplo Claude en una y Codex en otra. La pestaña muestra un punto verde y qué IA corre; la «x» la cierra.
- **Tema**: el botón de paleta muestra una miniatura de cada tema.
- **Copiar y pegar**: Ctrl+C copia si hay texto seleccionado (si no, interrumpe, como en cualquier terminal) y Ctrl+V pega.

> Abre la IA desde Zinc. Si la abres en otra carpeta, no lee el `CLAUDE.md` de la bóveda y no sabe que está en Zinc.


## 4. Equipo de IA

Varias IAs trabajando a la vez, cada una con un rol, en su propia pestaña.

1. Terminal IA → **«Equipo de IA»** (a la derecha de las pestañas). Se abre un diálogo centrado dentro de Zinc.
2. Escribe el objetivo. Si lo dejas vacío, el Coordinador te lo pregunta.
3. Marca los roles y elige Claude o Codex para cada uno.
4. **Lanzar equipo**: se abre una pestaña por rol y cada IA arranca con sus instrucciones.

| Rol | Qué hace |
|---|---|
| Coordinador | Divide el objetivo en tareas de `Tareas/` con `asignada:` y las reparte. No programa. |
| Programador | Hace sus tareas, las pasa a «en espera» y anota qué hizo. |
| Revisor | Prueba lo que está en espera y lo marca hecho o lo devuelve a pendiente. |
| Organizador | Guarda las decisiones en notas y ordena el grafo. |

Cada pestaña es una terminal interactiva y admite mensajes y aprobaciones del agente. Los roles intercambian preguntas, encargos y entregas en el **Tablero del equipo**. Al terminar, el agente deja sus comprobaciones y los extractos pertinentes de la salida para que el Coordinador pueda revisar la entrega y responder en el tablero.

Para compartir texto real de la terminal, usa **Compartir salida con Coordinador**, revisa el extracto y pulsa **Compartir**. Zinc guarda el texto editado en la bóveda para que el Coordinador pueda consultarlo.

En el mismo panel está el interruptor del **Organizador de fondo** (ver [Automatizaciones](#10-automatizaciones)).

## 5. Cómo guarda la IA el conocimiento

La bóveda trae un `CLAUDE.md` (lo lee Claude Code) y un `AGENTS.md` (lo lee Codex) con las mismas reglas. Con ellas la IA, sin que se lo pidas:

- Guarda en `Notas/` lo que merece recordarse (decisiones, explicaciones, resúmenes de sesión) y amplía una nota existente antes de crear otra.
- Enlaza ideas con `[[Título de otra nota]]` y etiqueta con `#etiqueta`.
- Crea tareas, proyectos y objetivos cuando se mencionan, y marca las tareas como hechas al terminarlas.
- Lee la bóveda «por grafo»: empieza por la nota central y baja solo por lo que necesita, para gastar menos tokens.

### Jerarquía del grafo

Cada nota tiene un nivel (`nivel:` en la cabecera), una línea `↑ [[Padre]]` bajo el título, y cada padre lista a sus hijos en una sección `## Mapa`.

| Nivel | Qué es |
|---|---|
| `central` | El centro de todo; solo hay uno. |
| `principal` | Cada proyecto o área grande. Cuelga del central. |
| `subtema` | Mini-centro dentro de un principal: un módulo, una decisión grande, el plan de trabajo. |
| `detalle` | Lo que se va haciendo: resúmenes de sesión, ideas sueltas, datos concretos. |

Los títulos son cortos, de 1 a 3 palabras. Si uno tiene que ser largo, `corto:` en la cabecera da el nombre que muestra el grafo.

Puedes editar `CLAUDE.md` y `AGENTS.md` para cambiar cómo trabaja la IA. Mantén los dos iguales.

## 6. Notas

- **Ctrl+N** crea una nota. **Ctrl+S** guarda (también se guarda sola).
- **Ctrl+E** cambia entre editar y vista previa.
- `[[Otra nota]]` enlaza y `#etiqueta` etiqueta.
- **Imágenes**: pégalas con Ctrl+V en el editor o usa «Insertar imagen». Se guardan en `Adjuntos/` y se incrustan como `![[foto.png]]`. Se ven en la vista previa y como nodos en el grafo. Las notas confidenciales, solo locales o excluidas no admiten imágenes.
- **Privacidad** de cada nota:
  - **Público** y **Privado** (el de por defecto): pueden enviarse a IAs externas.
  - **Confidencial**: solo IA local, salvo que lo permitas en Configuración → Privacidad.
  - **Solo local**: solo modelos locales (Ollama).
  - **Excluido de la IA**: no se envía a ningún modelo.
- «Notas» en la barra lateral vuelve a la lista de todas.

## 7. Tareas, proyectos y objetivos

Se crean desde su vista o los crea la IA. Cada uno es un archivo con cabecera:

```markdown
---
tipo: tarea
estado: pendiente        # pendiente | en curso | en espera | hecha | cancelada
prioridad: normal        # urgente | alta | normal | baja
vence: 2026-12-20
proyecto: "[[Zinc]]"
---

Descripción de la tarea.
```

- **Proyectos**: `tipo: proyecto`, con estado (activo, en pausa, terminado, archivado) y clase (académico, personal, software). Su progreso sale de sus tareas.
- **Objetivos**: `tipo: objetivo`, con horizonte y, si quieres, una meta medible (`meta`, `actual`, `unidad`).
- **«En espera»** sirve para lo que la IA dejó hecho y falta que tú pruebes o decidas. Sale en Inicio, en «Te toca a ti».

## 8. Grafo

- **Moverse**: arrastra el fondo, usa la rueda del ratón o desliza dos dedos en el touchpad. **Zoom**: Ctrl+rueda o pellizco con dos dedos.
- **Nodos**: arrastra uno y se queda fijo donde lo dejes. Clic lo selecciona y muestra sus vecinos; doble clic lo abre.
- **Tamaño**: según el nivel (central > principal > subtema > detalle) y el número de enlaces.
- **Formas** (botones de la izquierda): Orgánico (fuerzas), Círculo, Anillos, Espiral, Galaxias (un racimo por grupo de color), Árbol (por nivel, de arriba abajo) y Cuadrícula.
- **Panel de ajustes**: filtros (etiquetas, tareas, eventos, huérfanas), grupos de color, profundidad, fuerzas y texto.
- Los nombres que se pisarían se ocultan hasta que acercas el zoom.

## 9. Inicio

Widgets que puedes mover, ensanchar u ocultar con **«Personalizar»**: agenda de hoy, tareas para hoy, vencidas, último resumen, proyectos que requieren atención, objetivos, recientes, bandeja de entrada, conexiones sugeridas y estos dos:

- **Te toca a ti**: tareas en espera.
- **Uso de IA**:
  - El porcentaje usado del límite de **5 horas** y del **semanal** de Claude Code y de Codex, que se pone naranja al 70 % y rojo al 90 %. Pasa el ratón para ver cuándo se reinicia. No tienes que escribir `/usage`: Claude Code lo envía a la barra de estado de Zinc tras cada respuesta (necesita Node.js), y Codex lo deja en sus registros. Se actualiza cada minuto.
  - Los tokens que han gastado las IAs internas de Zinc en los últimos 30 días.

Claude Code solo aparece después de su primera respuesta en la terminal de Zinc. Lo que hagas con Claude fuera de Zinc no se cuenta.

## 10. Automatizaciones

Se ejecutan en tu PC mientras Zinc está abierto o en la bandeja. Vienen desactivadas: actívalas en **Automatizaciones**. Con presupuesto 0 solo usan IAs gratuitas (Ollama o Gemini gratis).

- Resumen matutino y nocturno, revisión semanal.
- Organización documental, detección de tareas, mantenimiento de memoria.
- Copia de seguridad y sincronización de integraciones.
- **Organizador de fondo**: cada 30 minutos coloca en el grafo hasta 8 notas que aún no tienen nivel. Elige su padre y les escribe `nivel:`, `↑ [[Padre]]` y su entrada en el `## Mapa` del padre. Solo añade, nunca borra, y deja un informe de lo que colocó. Las notas excluidas nunca llegan a la IA, y las de solo procesamiento local solo a Ollama.

Las IAs internas (Gemini, Claude por API, OpenAI, Ollama) se configuran en **Configuración → IA por API (opcional)**, y el presupuesto en **Presupuestos y uso**. Las claves se guardan en el Administrador de credenciales de Windows.

## 11. GitHub

- Conecta tu cuenta desde la vista **GitHub** (inicia sesión con `gh` en la terminal).
- Navega por tus repos como en github.com: código, commits, issues, PRs y releases.
- **«Trabajar con IA»** abre la terminal dentro del repo clonado. La IA lo cambia y sigue guardando notas en la bóveda.
- En **Cambios** ves cada diff y haces commit y push sin salir de Zinc.

## 12. Sincronización entre equipos

Zinc trae Syncthing: sincroniza la bóveda por la red local, directa y cifrada, sin servidores.

1. Abre Zinc en los dos equipos de la misma red.
2. En **Configuración → Sincronización**, copia el ID de uno y añádelo en el otro, y al revés.
3. Opcional: sincroniza también tus chats de Claude Code y Codex para continuarlos en el otro equipo con el botón de historial.

## 13. Actualizaciones

Zinc mira en GitHub si hay una versión nueva y se actualiza con un clic. Los cambios de cada versión están en el [CHANGELOG](../CHANGELOG.md).

## 14. Atajos de teclado

| Atajo | Qué hace |
|---|---|
| Ctrl+K o Ctrl+P | Paleta de comandos (por ejemplo «Abrir Claude Code en la terminal»). |
| Ctrl+1 … Ctrl+9 | Ir a Terminal IA, Inicio, Notas, Grafo, Tareas, Proyectos, Objetivos, Actividad, Bandeja. |
| Ctrl+N | Nueva nota. |
| Ctrl+Shift+N | Captura rápida a la bandeja. |
| Ctrl+B | Mostrar u ocultar la barra lateral. |
| Alt+← / Alt+→ | Atrás / adelante. |
| Ctrl+S | Guardar la nota. |
| Ctrl+E | Editar / vista previa. |
| Ctrl+C / Ctrl+V | Copiar / pegar en la terminal. |
| Ctrl+Tab / Ctrl+Mayús+Tab | Siguiente / anterior pestaña de terminal. |

## Nivel de IA por tarea

El Coordinador elige low, medium o high para cada ficha. El Organizador se ocupa de los documentos. En la pestaña del rol destinatario, pulsa Abrir junto a la ficha para iniciar su CLI con ese esfuerzo. Al terminar, Zinc guarda hasta 200 líneas (16 000 caracteres) de la terminal en una nota Salida del equipo, que puede sincronizarse con la bóveda. La terminal normal conserva la vista previa para revisar datos privados antes de compartirlos.

## Terminal compartida del equipo

En Terminal → Equipo de IA selecciona los trabajadores y abre la sesión. Solo Codex funciona sin cuota de Claude. El coordinador pregunta qué modelos priorizar (eficientes, normales o exigentes) antes de asignar el trabajo. Para combinar proveedores, elige Coordina Claude. Se requiere psmux con tmux.exe en PATH o la distribución portátil en %LOCALAPPDATA%/Zinc/tools/psmux-3.4.0, y los CLI de los proveedores elegidos. El primer uso de MCP descarga mediante npm la versión compatible de Codex.
