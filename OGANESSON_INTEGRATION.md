# Integración con Oganesson

Oganesson (aplicación Flutter + Supabase) **no se modifica** y Zinc **no accede a su base de datos**. La integración usa una carpeta de intercambio: Oganesson (o el usuario) exporta notas a una carpeta y Zinc la lee en modo solo lectura.

## Modos

1. **Con manifiesto** (recomendado): la carpeta contiene `zinc-manifest.json`. Zinc usa los identificadores estables del manifiesto, así que renombrar o mover un archivo no crea duplicados.
2. **Sin manifiesto**: Zinc trata la carpeta como una carpeta local y usa la ruta relativa como identificador.

## Formato `zinc-manifest.json`

```json
{
  "format": "zinc-exchange",
  "version": 1,
  "source": "oganesson",
  "generated_at": "2026-12-02T10:00:00Z",
  "items": [
    {
      "id": "nota-8f2c",
      "title": "Apuntes de álgebra",
      "path": "notas/apuntes-algebra.md",
      "updated_at": "2026-12-01T18:30:00Z",
      "folder": "Universidad/Álgebra",
      "tags": ["algebra", "examen"],
      "attachments": ["adjuntos/diagrama.png"],
      "open_uri": "notas://nota/8f2c"
    }
  ]
}
```

| Campo | Obligatorio | Validación |
|---|---|---|
| `format`, `version` | sí | `"zinc-exchange"`, `1` |
| `items[].id` | sí | texto no vacío, ≤ 200 caracteres, único |
| `items[].path` | sí | ruta relativa segura (sin `..`, sin unidad ni ruta absoluta), dentro de la carpeta |
| `title`, `updated_at`, `folder`, `tags`, `attachments` | no | se recortan y validan; adjuntos con la misma regla de rutas |
| `open_uri` | no | solo se acepta `notas://nota/<id>` (deep link de Oganesson) |

Los elementos inválidos se descartan y se informan como avisos; nunca se confía en el manifiesto.

## Sincronización

- **Revisar** muestra cada elemento como Nuevo, Modificado, Sin cambios o Desvinculado.
- **Sincronizar** actualiza los modificados e importa los nuevos si «importar automáticamente» está activado.
- **Desvincular** conserva la copia en Zinc y la excluye de futuras sincronizaciones; se puede volver a vincular.
- **Desconectar** permite conservar o eliminar de Zinc los documentos importados. Los originales nunca se tocan.
- Cada sincronización queda registrada en `sync_log`. La automatización «Sincronizar integraciones» puede ejecutarla periódicamente.

## Lado Oganesson (propuesta, no implementada)

Oganesson ya tiene `lib/data/note_export.dart` y deep links `notas://nota/<id>`. Para generar el manifiesto bastaría con que su exportación escribiera, junto a los `.md`, el `zinc-manifest.json` descrito arriba. Ese cambio en Oganesson requiere tu autorización y no se ha realizado.
