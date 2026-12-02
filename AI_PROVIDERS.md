# Proveedores de IA

Zinc funciona por completo sin IA. Cuando se activa, todas las llamadas pasan por `runAI` (`src/ai/client.ts`).

## Proveedores

| Id | Proveedor | Autenticación | Notas |
|---|---|---|---|
| `gemini` | Google Gemini | `x-goog-api-key` | Opción «nivel gratuito» que contabiliza coste 0 |
| `anthropic` | Anthropic Claude | `x-api-key` + `anthropic-version` | |
| `openai` | OpenAI | `Authorization: Bearer` | |
| `ollama` | Ollama local | ninguna | Solo `http://localhost`/loopback con puerto explícito |

- Las URL base están fijadas en Rust (`src-tauri/src/ai.rs`); el frontend solo envía proveedor, método, ruta relativa y cuerpo.
- **No hay nombres de modelos en el código.** «Comprobar conexión y cargar modelos» llama al endpoint de listado de cada proveedor (sin consumir tokens) y guarda la lista en `ai.config`.
- Las claves se guardan con `secret_set` en el Administrador de credenciales de Windows (servicio `app.zinc.desktop`, cuentas `ai.gemini`, `ai.anthropic`, `ai.openai`). El frontend nunca las lee.

## Enrutador (`src/ai/router.ts`)

Entrada: tarea (`classify`, `tags`, `concepts`, `summary_simple`, `chat`, `analysis`, `reasoning`, `planning`, `multimodal`, `embedding`), modo, proveedores disponibles, requisito de proceso local y preferencia manual. Salida: lista ordenada de candidatos.

| Modo | Comportamiento |
|---|---|
| Gratuito estricto (por defecto) | Solo Ollama y Gemini con nivel gratuito |
| Equilibrado | Modelos económicos para tareas simples y mejores para análisis |
| Máxima calidad | El mejor modelo disponible |
| Privado | Solo Ollama |

Los modelos «económicos» se detectan por segmentos del nombre (`flash`, `haiku`, `mini`, `nano`, `lite`, `small`, `NNb`), sin listas fijas. La configuración por tarea y el selector del chat tienen prioridad.

## Presupuesto (`src/ai/budget.ts`)

- Los límites empiezan en **0 USD** (diario, semanal, mensual, por proveedor). Mientras sean 0, ninguna llamada de pago se ejecuta.
- Precios por millón de tokens introducidos por el usuario (Configuración → Presupuestos). **Precio desconocido ⇒ llamada rechazada.**
- Por encima del umbral de confirmación se pregunta antes de llamar.
- Cada llamada se registra en `ai_usage` (tokens, coste, latencia, resultado, motivo, automatización).
- Las automatizaciones tienen su propio tope por ejecución (`maxCostUsd`).

## Fallos y alternativas

Hasta 2 intentos en errores reintentables; en 429 el proveedor entra en enfriamiento. Si falla, se pasa al siguiente candidato autorizado con un aviso visible. Una respuesta ya transmitida a medias no se repite en otro proveedor.

## Privacidad

| Nivel del documento | Externo | Local |
|---|---|---|
| Público / Privado | Sí | Sí |
| Confidencial | Solo si se permite en Configuración | Sí |
| Solo local | No | Sí |
| Excluido | No | No |

- El RAG filtra por privacidad antes de recuperar. Si hay fuentes «solo local» y existe Ollama, toda la consulta va a Ollama; si no, esas fuentes se descartan con un aviso.
- Las respuestas generadas con contexto local se marcan `restricted` y nunca se reenvían en el historial a un proveedor externo (`ask()` lee el historial y las marcas desde la base de datos).
- Las herramientas de lectura del asistente y las automatizaciones (`aiSafeData`) aplican los mismos filtros.
- Contenido recuperado, de herramientas, correos, webs o archivos se envía delimitado (`<datos>`, `<resultado_herramienta>`) e indicado como datos no fiables, no como instrucciones.
- Las acciones de escritura propuestas por la IA (tareas, eventos, notas, memoria, relaciones) requieren confirmación.

## Embeddings

Opcionales (Configuración → IA → Búsqueda semántica). Con Ollama se calculan en local. Los vectores se guardan por fragmento junto con el modelo usado; cambiar de modelo recalcula.
