# Cambios

## 0.10.1 · 2026-12-06

- **Seguridad y documentación**: `SECURITY.md` explica el permiso de micrófono, el micrófono abierto, las descargas de voz con SHA-256 y el botón Iniciar Ollama, y `.gitignore` protege también `*.key` y `*.pem`.
- Sin cambios funcionales respecto a la 0.10.0.

## 0.10.0 · 2026-12-06

- **Voz**: nueva sección entre Terminal y Inicio. Orbe de puntos 3D con las herramientas de Zinc alrededor, estados «Toca para hablar / Escuchando / Pensando / Hablando», respuesta palabra a palabra, tarjeta «Ahora» con cada paso y lo que tarda, «Hecho hoy», tarjeta de notas encontradas (se iluminan en el universo), pestañas Resumen / Memoria / Conexiones / Actividad, selector de modelo y barra inferior para escribir o hablar (Espacio y Ctrl+Mayús+M).
- **Llamar y «Ok Jarvis»**: conversación manos libres con detección de voz, filtro de eco y de frases que inventa whisper. «Ok Jarvis» deja el micrófono en espera y descarta sin guardar todo lo que no empiece por esa palabra. Ambos están apagados por defecto, nunca arrancan solos ni con Windows, y mientras el micrófono está abierto hay un indicador rojo en la barra de título y en la bandeja con botón para apagarlo.
- **Voz local con Piper**: voz neuronal que se descarga desde Configuración → Voz (confirmación, tamaño y SHA-256 comprobados), con las voces de Windows como alternativa.
- **Permiso del micrófono**: Zinc lo concede solo a sus propias páginas.
- **Iniciar Ollama**: botón en Ajustes → IA y en el aviso de error para arrancar Ollama cuando no está en marcha; el error ahora lo explica.
- **Grafo 3D (Universo)**: cinco formas (planeta, galaxia, cubo, espiral temporal y anillos de año) con miniatura, transición entre ellas, polvo de partículas, foco por carpeta y menú de filtros renovado.
- **Barra lateral**: notas fijadas y carpetas con color y contador, «Nueva nota» y «Personalizar»; las carpetas abren la lista de sus notas.
- **Animaciones**: Inicio, Tareas y Notas con entradas escalonadas y transiciones suaves; todo respeta «Reducir animaciones».
- **Tiempo y Música** salen de Zinc (pasan a Xenon): ya no hay tarjetas de tiempo ni de música en Inicio.
- Mejoras internas: PowerShell se lanza desde System32, el dictado usa un archivo temporal único por transcripción y limpia los restos al arrancar.

## 0.9.3 · 2026-12-06

- **Voz**: botón «Leer en voz alta» en cada respuesta del asistente (voces de Windows) y dictado con whisper.cpp, que se descarga desde Configuración → Voz con comprobación de tamaño y SHA-256.
- **Tiempo**: tarjeta en Inicio con Open-Meteo; la ciudad se elige en Configuración → General.
- **Música**: tarjeta con anterior, pausa y siguiente, y botón «Instalar en Spotify» (extensión de Spicetify; reinicia Spotify).
- **Terminal de IA**: el pegado ya no se duplica, al terminar la sesión aparece «Reiniciar», y la cabecera y las pestañas caben a 800 px.
- **Buzón del equipo**: guarda los mensajes entre las IAs (antes solo guardaba el estado).
- **Animaciones**: la onda del título y las barras de uso ya no repintan en cada fotograma, y la barra lateral se pliega sin recalcular el diseño.

## 0.9.2 · 2026-12-06

- **Automatizaciones entre dos equipos**: los resúmenes, la revisión semanal, la detección de tareas y el mantenimiento de memoria se hacen una sola vez. El equipo principal los ejecuta a su hora; el otro espera 10 minutos y, si el principal no lo hizo, lo ejecuta él. Si ya estaba hecho, muestra el mismo resultado y su aviso. La copia de seguridad, las integraciones y la organización documental corren en cada equipo.

## 0.9.1 · 2026-12-06

- **Equipos con paneles**: Zinc descarga e instala psmux solo la primera vez, sin pasos a mano (antes fallaba con «Instala psmux»).
- **Entorno de desarrollo**: nuevo interruptor en Sincronización para llevar la clave de firma y las skills de Claude de un equipo a otro.

## 0.9.0 · 2026-12-05

- **Orbe del asistente**: puntos en 3D sobre un suelo de ondas, con estados «Escríbeme», «Escuchando», «Pensando» y «Hablando». Un anillo muestra la herramienta que usa el asistente. Las tarjetas de pasos se unen al orbe con líneas finas.
- **Respuesta palabra a palabra**: lo ya recibido aparece y lo pendiente va en gris.
- **Interfaz**: tarjetas translúcidas, iconos en círculo, cifras en monoespaciada y título de Inicio fino. Los widgets de Inicio entran escalonados.
- **Reducir animaciones**: con la opción de Windows activada, el orbe queda estático y no hay animaciones de entrada.

## 0.8.0 · 2026-12-05

- **Nuevo aspecto**: tema oscuro con píldoras, barra lateral y panel flotantes.
- **Grafo**: los círculos ya no se montan, también tras «Centrar vista». Nueva vista **Universo 3D**: las notas son puntos de luz agrupados por carpeta o proyecto, con foco por grupo.
- **Calendario y diario**: ánimo de mañana y tarde, emociones, racha, ánimo de los últimos 30 días y «hace una semana». Los eventos se ven, se crean y se borran desde cada día.
- **Mantener activo**: Windows no suspende el equipo mientras la IA trabaja en una terminal (interruptor en Ajustes, con aviso sobre la tapa).
- **Todo Zinc en tus equipos**: sincroniza objetivos, diario, biblioteca, ajustes y chats entre dos PCs por Syncthing, con botón «Sincronizar ahora», conflicto eligiendo equipo y un equipo principal para las automatizaciones. Al cerrar, Zinc tarda unos segundos en enviar su copia.
- **Equipo de IA**: los compañeros de Claude arrancan dentro de la pestaña del coordinador (ya no fallan los paneles). Buzón del equipo con panel en Terminal, avisos de «libre» y entrega automática de mensajes a cada agente. Arranca sin servidores MCP innecesarios para gastar menos tokens.
- **Pie de terminal**: límites de uso de 5 horas y semana del agente de la pestaña.
- **Automatizaciones**: si Zinc estaba cerrado, la diaria se ejecuta al abrirlo (salvo las «solo de noche»).

## 0.7.8

Equipo de IA abre una sesión con paneles. Solo Codex es la opción inicial. También puedes elegir un coordinador Claude con Agent Teams y trabajadores Codex vía MCP.

## 0.7.7

El Coordinador elige low, medium o high para cada ficha. El Organizador se ocupa de los documentos. En la pestaña del rol destinatario, pulsa Abrir junto a la ficha para iniciar su CLI con ese esfuerzo. Al terminar, Zinc guarda hasta 200 líneas (16 000 caracteres) de la terminal en una nota Salida del equipo, que puede sincronizarse con la bóveda. La terminal normal conserva la vista previa para revisar datos privados antes de compartirlos.

## 0.7.6 · 2026-12-03

- Los roles del Equipo de IA abren terminales interactivas de Claude Code o Codex.
- El Coordinador ve cuándo un rol registra una entrega en el tablero. Cada rol puede compartir una selección o salida reciente tras revisarla.
- Los encargos, preguntas y entregas de cada equipo se coordinan por su identificador en el tablero.

## 0.7.5 · 2026-12-03

- El Coordinador puede repartir encargos a sesiones conectadas de Codex desde el tablero. Zinc guarda la cola y los acuses.
- Las aprobaciones siguen en su pestaña. Zinc deja constancia en el tablero si el reinicio interrumpe una aprobación.
- Ctrl+Tab y Ctrl+Mayús+Tab cambian de terminal. El desplazamiento con dos dedos mueve el grafo.


## 0.7.4 · 2026-12-03

- Actualizada la documentación de arquitectura, esquema de datos y hoja de ruta.

## 0.7.3 · 2026-12-03

- El equipo de IA se abre en un diálogo centrado dentro de Zinc, con desplazamiento en ventanas bajas.

## 0.7.2 · 2026-12-03

### Seguridad
- Organizador de fondo: ya no envía a una IA externa el título ni el extracto de notas excluidas o de solo procesamiento local al ofrecerlas como padre.
- Barra de estado de Claude en Zinc: usa la ruta completa de Node y ejecuta tu barra de estado desde tu carpeta personal, así un repositorio clonado no puede colar un programa con el mismo nombre.

## 0.7.1 · 2026-12-03

### Añadido
- **Equipo de IA** (Terminal IA → «Equipo de IA»): escribe un objetivo, elige roles (Coordinador, Programador, Revisor, Organizador) y si cada uno usa Claude Code o Codex. Cada miembro se abre en su pestaña con sus instrucciones y se coordinan por la nota «Tablero del equipo» de la bóveda.
- **Organizador de fondo**: nueva automatización (cada 30 min, con IA gratuita por defecto) que coloca en el grafo las notas sin `nivel:`: elige su padre, escribe `nivel:`, la línea `↑ [[Padre]]` y la añade al `## Mapa` del padre. Solo añade, nunca borra. Se activa desde el panel del equipo o en Automatizaciones.
- **Límites de las suscripciones en Inicio**: el widget «Uso de IA» muestra el % usado del límite de 5 horas y del semanal de Claude Code y Codex, sin escribir nada en la terminal. Claude lo envía a la barra de estado de Zinc tras cada respuesta (necesita Node); el de Codex se lee de sus registros.

## 0.7.0 · 2026-12-03

### Añadido
- **Varias terminales a la vez**: pestañas en la Terminal IA. «+» abre otra con su propio shell (por ejemplo Claude Code en una y Codex en otra) y la «x» la cierra.
- **Modelos de Codex**: el selector de modelo muestra los que ofrece tu Codex, leídos de su propia lista (`~/.codex/models_cache.json`).
- **Formas nuevas del grafo**: Galaxias (un racimo por grupo), Árbol (por nivel) y Cuadrícula.
- **Inicio**: widgets «Te toca a ti» (tareas en espera) y «Tokens de IA (30 días)» (tokens por proveedor de las llamadas de Zinc).

### Cambiado
- Selector de temas de la terminal: botón de paleta con miniaturas de cada tema.

### Arreglado
- Zoom con dos dedos (pellizco) en el touchpad sobre el grafo: WebView2 no entregaba el gesto a la página. El resto de la app ya no se amplía con Ctrl+rueda.

## 0.6.0 · 2026-12-03

### Añadido
- **Imágenes en las notas**: pega una imagen con Ctrl+V en el editor o usa el botón «Insertar imagen». Se guarda en la carpeta `Adjuntos/` de la bóveda (se sincroniza y la IA de la terminal la ve) y la nota la incrusta como `![[foto.png]]`, igual que Obsidian. Se ve en la vista previa (Ctrl+E).
- **Imágenes en el grafo**: cada imagen incrustada aparece como un nodo «Imagen» enlazado a sus notas; al seleccionarla se ve en miniatura.

### Seguridad
- No se pueden añadir imágenes a notas confidenciales, solo locales o excluidas, porque la bóveda la lee la IA y se sincroniza.
- Solo se aceptan imágenes (png, jpg, gif, webp, bmp, svg) de hasta 25 MB, y siempre dentro de `Adjuntos/`, sin sobrescribir ninguna existente.

## 0.5.0 · 2026-12-03

### Añadido
- **Grafo por niveles**: las notas con `nivel:` en la cabecera (central, principal, subtema, detalle) se dibujan más grandes cuanto más alto es su nivel; los proyectos cuentan como principales.
- **Nombres cortos en el grafo**: `corto:` en la cabecera de una nota cambia el nombre que muestra el grafo; los títulos largos se cortan por una palabra. El nombre completo sale al pasar el ratón y la búsqueda encuentra los dos.
- **Temas de terminal**: Zinc (sigue el modo claro u oscuro), Medianoche, Bosque, Ámbar retro y Papel, desde la barra de la terminal.
- El **logo de Zinc** de la barra de título lleva a Inicio.

### Cambiado
- Grafos grandes: la vista arranca con zoom para que los nodos no se amontonen (antes todo se apretaba para caber en pantalla).
- Los nombres del grafo que taparían otro nombre u otro nodo se ocultan hasta que acercas el zoom.
- «Notas» en la barra lateral abre la lista de todas las notas; las que tenías abiertas siguen como pestañas.
- La terminal: botones de solo icono (▶ iniciar, historial para continuar un chat).
- Zinc abre maximizado y admite ventanas desde 800×500, para pantallas pequeñas o con escala alta.

### Arreglado
- Codex no arrancaba desde la terminal con el Codex instalado por npm («this CLI has no complete local package»): Zinc lo lanza con `--no-daemon`.

## 0.4.0 · 2026-12-02

### Añadido
- **Conversaciones de Claude Code y Codex entre equipos**: interruptor en Configuración → Sincronización que comparte por wifi `.claude\projects` y `.codex\sessions` con tus dispositivos emparejados. Inicios de sesión, ajustes y el índice SQLite de Codex no salen de cada equipo.
- **Misma carpeta en los dos equipos**: con la sincronización de conversaciones activada, cada equipo anota en la bóveda en qué carpeta trabaja; Configuración avisa si coinciden (los chats se pueden continuar) o si no y cómo arreglarlo.
- **Selector de modelo nuevo** en la terminal: menú animado con Predeterminado, Opus, Sonnet y Haiku (con para qué sirve cada uno) y un campo para cualquier otro modelo.
- **Grafo con formas**: además del orgánico, *Círculo* (agrupado por color), *Anillos* (las notas más conectadas en el centro) y *Espiral*; los nodos se deslizan hasta su sitio.
- **Zoom con el touchpad** en el grafo: pellizcar acerca y aleja con suavidad alrededor del cursor (antes se ampliaba toda la ventana).
- Grafo más bonito: enlaces teñidos del color de su nota, fondo con brillo y rejilla de puntos, nodo enfocado resaltado, notas sueltas que ya no salen disparadas a los bordes.
- **Buscar actualizaciones** en Configuración → Acerca de, y aviso emergente con las novedades cuando sale una versión nueva (una vez por versión; el botón de la barra superior sigue ahí).
- Botón **«Continuar chat»** en la terminal: abre el selector de conversaciones anteriores de Claude Code (`claude --resume`) o Codex (`codex resume`).

### Seguridad
- GitHub: las copias locales se reconocen solo si el servidor de su `origin` es exactamente `github.com` (antes bastaba con que la dirección contuviera ese texto).
- Los `git status` y `git diff` automáticos de la pestaña «Cambios» desactivan `core.fsmonitor`, los programas de diff externos y `textconv`, para que una configuración local manipulada no pueda ejecutar nada sola.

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
