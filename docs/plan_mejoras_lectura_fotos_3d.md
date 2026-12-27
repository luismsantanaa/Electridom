# Plan de mejoras: lectura de planos en foto y modelo 3D

**Fecha:** 26 de diciembre de 2026
**Estado:** implementado en diciembre de 2026, con OpenAI como único servicio de IA
**Alcance:** planos en JPG, JPEG, PNG, WEBP y TIFF

## 1. Resumen

Hoy el sistema mide los píxeles de la foto, pero **no lee los números de las cotas**, y el visor 3D solo acepta DXF y DWG.

Este plan propone:

1. Leer las cotas con un modelo de visión económico, sobre recortes ampliados.
2. Calcular la geometría con código: la IA lee números y el código decide dónde van los muros.
3. Pedir al usuario que revise solo lo que no coincide.
4. Generar desde la foto el mismo modelo 3D que ya usa el visor.

**Modelo recomendado:** Claude Haiku 5.5, con Claude Sonnet 5.6 solo para los recortes dudosos. Costo estimado: **US$0.05 por plano**, y unos US$0.35 cuando hace falta el segundo modelo. Se confirma con la prueba de la fase 1.

### Fuera de alcance

- **La lectura y presentación de DXF y DWG.** Funciona bien y no debe cambiar. Los archivos compartidos solo reciben campos opcionales.
- **Los muebles.** La primera versión muestra los espacios vacíos.
- **Los planos en PDF.** Pueden usar este mismo proceso más adelante.
- **El entrenamiento de YOLOv8.** Este plan no depende de él.

## 2. Situación actual

| Paso | Qué hace hoy | Limitación |
|---|---|---|
| Corrección (`photo/correction.py`) | Corrige luz, perspectiva y giro | Ninguna para este plan: **se conserva** |
| Escala (`photo/rooms.py`) | Usa una distancia marcada por el usuario | Todo depende de una sola medida |
| Muros (`photo/rooms.py`) | Busca líneas horizontales y verticales con OpenCV | Las líneas pálidas, puertas y muebles pueden unir o partir espacios |
| Segunda lámina (`photo/rooms.py`) | Confirma los muros que aparecen en ambas láminas | No aprovecha sus cotas |
| Textos (`photo/labels.py`) | Lee nombres con OCR y una lista fija | Cuenta los números, pero no los lee. Faltan "billar", "clóset" y "escalera", entre otros |
| Medidas (`photo/reading.py`) | Las calcula por píxeles (`geometry`) | Nunca vienen de una cota |
| 3D (`api/routes/drawings.py`) | Rechaza todo lo que no sea DXF o DWG | Las fotos no tienen 3D |

### Problemas encontrados en la integración actual con IA

Afectan a los dibujos exportados como imagen y a los PDF de baja calidad. Las fotos de cámara no pasan por este código.

- `vision_classifier.py` pide los vértices en porcentajes, pero se guardan como si fueran metros.
- Los tipos de espacio se piden en inglés (`bedroom`) y la aplicación los usa en español (`dormitorio`).
- La clave del caché es la fecha de un archivo temporal, que cambia en cada proceso. El caché no llega a usarse.
- El límite diario se guarda en memoria: se pierde al reiniciar y no se comparte entre procesos.
- El modelo se define en dos lugares con valores distintos: `gpt-4o` en `config.py` y `gpt-4o-mini` en `vision_classifier.py`.

## 3. Proceso propuesto

```text
Foto(s)
  → corrección de luz y perspectiva           (existe)
  → marcas del usuario: niveles y giro        (existe)
  → recortes ampliados                        (nuevo, código)
  → lectura de cotas y elementos              (nuevo, IA)
  → ajuste y comprobación de medidas          (nuevo, código)
  → revisión de lo que no coincide            (nuevo, usuario)
  → geometría final → espacios + modelo 3D    (nuevo, código)
```

### Reglas de diseño

1. **La IA lee y el código calcula.** El modelo devuelve números, textos y posiciones aproximadas; nunca áreas ni muros definitivos. La documentación de los proveedores advierte que sus coordenadas son aproximadas.
2. **Cada medida indica su origen:** cota leída, cota calculada, píxeles o usuario.
3. **Lo que corrige el usuario siempre gana** y no se pierde al leer de nuevo.
4. **Si la IA falla, todo sigue funcionando** con el método actual y la referencia manual.
5. **Una cota dudosa se muestra como dudosa.** No se completa ni se inventa.

### 3.1 Recortes

- Se recorta solo dentro de las áreas que marcó el usuario. Así no se envía el cajetín, que suele tener nombres, cédulas y dirección.
- Cada nivel se divide en unos 6 recortes con 15 % de solape, para no cortar números.
- Cada recorte se amplía de 3 a 4 veces, hasta cerca de 1400 × 1000 píxeles.
- **Se envía también girado 90°,** porque los modelos leen peor el texto vertical y la mitad de las cotas lo son.
- Se parte de la imagen con más resolución disponible, no de una copia reducida.

Ampliar no recupera detalle perdido. Si los números miden muy pocos píxeles, el sistema debe pedir otra foto. El mínimo se fija con los datos de la fase 1.

### 3.2 Lectura con IA

Dos tipos de consulta, ambas con salida JSON obligatoria:

| Consulta | Imagen | Devuelve |
|---|---|---|
| Cotas | Cada recorte de la lámina dimensionada | Valor, orientación, extremos aproximados y si es legible |
| Estructura | Vista general de cada nivel | Nombres de espacios, puertas, ventanas, escaleras y aberturas |

Ejemplo de respuesta de cotas, con posiciones en píxeles del recorte:

```json
{
  "dimensions": [
    {
      "text": "3.50",
      "value_m": 3.5,
      "orientation": "horizontal",
      "start": {"x": 212, "y": 88},
      "end": {"x": 940, "y": 90},
      "legible": true
    }
  ]
}
```

La instrucción debe incluir tres reglas: copiar el texto exacto, marcar `legible: false` ante la duda y no deducir valores a partir de otros.

### 3.3 Ajuste y comprobación

Es la parte más importante del plan y no usa IA.

1. Pasar las posiciones de cada recorte a la imagen corregida.
2. Unir las cotas repetidas por el solape o por la lectura girada. Si los valores difieren, se marcan como dudosas.
3. Acercar cada extremo a la línea de cota o al muro más próximo que detecta OpenCV.
4. Calcular la escala con todas las cotas legibles y descartar las que no encajan. La referencia manual pasa a ser opcional.
5. Comprobar que las cotas parciales de cada cadena sumen el total, con una tolerancia de 2 cm.
6. Calcular la posición de los muros por mínimos cuadrados, dando más peso a las cotas que cumplen la suma.
7. Comparar con los píxeles. Una diferencia mayor de 5 cm o 3 % se envía a revisión.

Para usar las cotas de una lámina sobre la otra hace falta la alineación entre ambas. `_confirmed_lines` ya la calcula, pero no la devuelve: hay que extraerla a una función propia.

### 3.4 Segundo modelo

Solo se consulta el modelo de más capacidad cuando:

- una cadena no suma,
- dos lecturas de la misma cota no coinciden, o
- una cota ilegible es necesaria para ubicar un muro.

Máximo de 5 recortes y dos vistas generales por plano. Si la duda continúa, decide el usuario.

## 4. Modelo de IA recomendado

### Comparación

Precios oficiales consultados el 26 de diciembre de 2026, en US$ por millón de tokens.

| Modelo | Entrada | Salida | Costo estimado por plano | Comentario |
|---|---:|---:|---:|---|
| **Claude Haiku 5.5** | 0.10 | 0.50 | **0.05** | **Recomendado.** Admite imágenes de hasta 2576 px por lado |
| GPT-6 Luna | 0.10 | 0.50 | 0.05 | Alternativa al mismo precio. El proyecto ya usa OpenAI |
| Gemini 2.5 Flash-Lite | 0.10 | 0.40 | No calculado | El más barato por token, pero de una generación anterior |
| GPT-4o mini (actual) | 0.15 | 0.60 | 0.20 | Unas 4 veces más caro: cuenta muchos más tokens por imagen |
| Claude Sonnet 5.6 | 2.00 | 10.00 | 0.92 | Muy caro para todo; adecuado como segundo modelo |

### Recomendación

- **Lectura general:** Claude Haiku 5.5 (`claude-haiku-5-5`).
- **Casos dudosos:** Claude Sonnet 5.6 (`claude-sonnet-5-6`).

**Qué no está demostrado:** no hay una medición de estos modelos leyendo planos dominicanos. Haiku 5.5 y GPT-6 Luna cuestan lo mismo, así que la fase 1 debe comparar ambos con los mismos recortes. Si Luna iguala o supera a Haiku, conviene quedarse con OpenAI y no agregar otro proveedor.

### Cálculo del costo

Supuesto: 2 láminas, 2 niveles, 6 recortes por nivel en 2 orientaciones (24 recortes) y 4 vistas generales.

| Concepto | Tokens |
|---|---:|
| 24 recortes: 1,800 de imagen + 1,500 de instrucciones cada uno | 79,200 |
| 4 vistas generales de 4,779 + 4,000 de instrucciones | 23,116 |
| **Total de entrada** | **102,316** |
| **Total de salida**, incluido el razonamiento (supuesto) | **72,000** |

- **Haiku 5.5:** 0.102 × 0.10 + 0.072 × 0.50 = **US$0.046**.
- **Segundo modelo**, cuando se usa: unos **US$0.31** adicionales.
- **100 planos al mes**, con un caso conservador de 30 % que necesite el segundo modelo: unos **US$14**.

La salida es el dato menos seguro y el que más pesa. La fase 1 debe medirla.

Notas sobre las estimaciones:

- La de Luna usa la regla de tokens por imagen publicada para GPT-5.6 Luna, porque la guía consultada no menciona GPT-6 Luna.
- Haiku 5.5 sube a US$0.50 y US$2.50 si una sola consulta pasa de 100,000 tokens. Aquí cada recorte es una consulta de unos 3,300.

### Controles de costo

- Límite por plano (US$0.50 sugerido) y límite diario, guardados en Redis.
- Caché por contenido de la imagen, modelo y versión de la instrucción.
- Registro de tokens y costo en `processing_result.metadata`.
- Interruptor para apagar la IA sin publicar una versión nueva.

### Privacidad

- Avisar al usuario, antes de la primera lectura, que se enviarán recortes a un servicio externo, y pedir su aprobación.
- Enviar solo las áreas marcadas y sin los datos internos de la foto, como la ubicación GPS.
- Revisar las condiciones de retención del proveedor antes de publicar.
- No registrar imágenes ni claves en los logs.

## 5. Modelo 3D desde la foto

La foto debe producir el **mismo formato `Model3D`** que recibe el visor (`frontend/src/shared/types/plan.types.ts`). Así se reutiliza `Model3DViewer.tsx`.

| Elemento | Origen | Primera versión |
|---|---|---|
| Muros | Geometría ajustada | Con su espesor real, si está acotado; si no, 0.15 m |
| Puertas | IA para ubicarlas y OpenCV para confirmarlas | Hueco, dintel y hoja |
| Ventanas | IA y revisión del usuario | Hueco con vidrio; antepecho y altura estándar |
| Escaleras | IA y revisión del usuario | Escalones según el número de huellas del plano |
| Pisos y nombres | Espacios detectados | Igual que hoy |
| Altura y losa | Valor estándar, editable | 2.70 m y 0.15 m |

Detalles que hay que cuidar:

- En la foto, el eje Y crece hacia abajo; en el visor, hacia arriba. Hay que invertirlo o la casa saldrá reflejada.
- Los niveles deben alinearse entre sí por la escalera o por los muros exteriores comunes.
- La lectura de fotos usa el tipo `garage` y los colores del visor usan `garaje`. Hay que unificarlos.
- El espesor de cada muro, las ventanas y los escalones se agregan como **campos opcionales**. Un modelo de DXF que no los traiga debe verse igual que hoy.

### Mejoras de presentación

Después de validar la geometría:

1. Sombras suaves y materiales sencillos para piso, muro y vidrio.
2. Cotas visibles sobre los espacios, con un botón para ocultarlas.
3. Vista por nivel y corte de altura, para ver el interior sin techo.
4. Color distinto para los elementos supuestos o sin confirmar.

## 6. Revisión por el usuario

En `PhotoReader.tsx`:

- Mostrar las cotas sobre la foto: verde si está comprobada, amarillo si es dudosa y azul si la corrigió el usuario.
- Listar solo las dudas, con el recorte ampliado y un campo para escribir el valor.
- Al corregir una cota, recalcular sin volver a consultar la IA.
- Permitir agregar, mover o borrar puertas, ventanas y muros.
- Mantener la referencia manual para planos sin cotas.

## 7. Cambios en el código

### Archivos nuevos en `plan-service/app/services/`

| Archivo | Responsabilidad |
|---|---|
| `ai/vision_client.py` | Interfaz común para los proveedores, límites, caché y registro de costo |
| `photo/tiles.py` | Recortes, ampliación, giro y conversión de coordenadas |
| `photo/dimension_reading.py` | Consultas a la IA y validación de la respuesta |
| `photo/dimension_solver.py` | Escala, cadenas y posición de muros |
| `photo/openings.py` | Puertas, ventanas y escaleras |
| `photo/model_3d.py` | Conversión a `Model3D` |

### Archivos que cambian

| Archivo | Cambio |
|---|---|
| `photo/rooms.py` | Devolver líneas y alineación entre láminas |
| `photo/reading.py` | Usar las medidas ajustadas y su origen |
| `photo/labels.py` | Ampliar los nombres de espacios |
| `schemas/photo.py` | Cotas, aberturas y correcciones del usuario |
| `tasks/process_pdf.py` | Iniciar la lectura con IA en una tarea aparte |
| `core/config.py` | Único lugar para modelos, límites e interruptor |
| `api/routes/plans.py` | Guardar correcciones y recalcular |
| `api/routes/drawings.py` | Rama para imágenes; la rama DXF/DWG queda igual |
| `backend/.../plans-gateway/` | Exponer las rutas nuevas |
| `PhotoReader.tsx`, `PlansPage.tsx`, `Model3DViewer.tsx`, `plan.types.ts` | Revisión de cotas y 3D para fotos |

**Datos:** las cotas y la geometría caben en `plans.processing_result`, que ya es JSONB. No hace falta migrar la base de datos al principio.

**Tiempo de proceso:** hoy cada tarea se corta a los 120 segundos. Las consultas deben ir en paralelo, con un máximo simultáneo, y en una tarea con su propio límite.

**Respuestas de la IA:** hay que tratar las respuestas cortadas, las que no cumplen el esquema y las rechazadas. Ninguna debe dejar el plano en estado fallido.

## 8. Fases

Cada fase se puede entregar y probar por separado.

### Fase 0: base de medición

- [ ] Reunir 10 planos o más, de distintos arquitectos y calidades de foto.
- [ ] Anotar a mano sus cotas, espacios, puertas y ventanas.
- [ ] Medir los resultados del método actual con esos planos.
- [ ] Guardar una muestra de resultados DXF para detectar cambios no deseados.

Los planos reales contienen datos personales: no deben subirse al repositorio sin permiso y sin ocultarlos.

**Termina cuando:** existe un informe con el error actual de cada plano.

### Fase 1: prueba de lectura de cotas

- [ ] Crear un script independiente con recortes y consulta a la IA.
- [ ] Comparar Claude Haiku 5.5 y GPT-6 Luna con los mismos recortes.
- [ ] Medir aciertos, números inventados, tiempo, tokens y costo real.
- [ ] Probar con y sin giro, y con distintos tamaños de recorte.

**Termina cuando:** se elige el modelo con datos. Si ninguno alcanza el 90 % de aciertos en fotos legibles, **se detiene el plan y se revisa el enfoque**.

### Fase 2: ajuste de medidas

- [ ] Extraer la alineación entre láminas.
- [ ] Crear el cálculo de escala, cadenas y muros.
- [ ] Integrar el segundo modelo para los casos dudosos.

**Termina cuando:** se cumplen las metas de medidas de la sección 9.

### Fase 3: integración en la aplicación

- [ ] Cliente de IA, configuración única, límites y caché.
- [ ] Corregir los problemas de `vision_classifier.py` o reemplazarlo.
- [ ] Tarea independiente, con funcionamiento normal si falla la IA.
- [ ] Aviso de privacidad y pantalla de revisión de cotas.

**Termina cuando:** un usuario sube dos fotos, corrige las dudas y obtiene sus espacios medidos.

### Fase 4: modelo 3D básico

- [ ] Muros, pisos, puertas y niveles alineados.
- [ ] Abrir el visor 3D para planos en foto.

**Termina cuando:** el 3D coincide con el plano y las pruebas de DXF no muestran cambios.

### Fase 5: 3D completo

- [ ] Ventanas, escaleras y espesores.
- [ ] Editor de aberturas.
- [ ] Mejoras de presentación de la sección 5.

### Orden y dependencias

```text
Fase 0 → Fase 1 → Fase 2 → Fase 3 → Fase 5
                       └→ Fase 4 ──┘
```

Las fases 0 y 1 son las más baratas y resuelven la mayor duda. **No conviene empezar por la pantalla ni por el 3D.**

## 9. Metas

Son objetivos iniciales. Deben revisarse con los resultados de la fase 0.

| Medida | Meta |
|---|---|
| Cotas legibles leídas correctamente | 95 % o más, con el segundo modelo |
| Cotas erróneas presentadas como comprobadas | Menos de 1 % |
| Error de ancho y largo por espacio | Mediana de 3 cm o menos |
| Error de área por espacio | 3 % o menos en 9 de cada 10 |
| Espacios detectados | 90 % o más |
| Cotas que revisa el usuario | 10 % o menos |
| Tiempo de lectura | 90 segundos o menos |
| Costo por plano | US$0.10 en promedio; US$0.50 como máximo |
| Resultados DXF modificados | Ninguno |

La segunda meta es la más importante: una medida dudosa se puede corregir, pero una medida falsa que parece segura llega al cálculo eléctrico.

Para cumplir el costo promedio de US$0.10, el segundo modelo debe usarse como mucho en 1 de cada 6 planos.

## 10. Pruebas

- **Recortes:** ida y vuelta de coordenadas, con giro y sin él.
- **Ajuste:** plano sintético con medidas conocidas, una cota errónea, una faltante y una cadena que no suma.
- **IA:** respuestas grabadas; las pruebas automáticas no consultan el servicio real.
- **Fallos:** sin clave, límite alcanzado, respuesta cortada, rechazo y espera agotada.
- **3D:** orientación, alineación de niveles, huecos y formato compatible.
- **DXF:** comparación con los resultados guardados en la fase 0.
- **Medición con planos reales:** se ejecuta a mano, porque tiene costo.

## 11. Riesgos

| Riesgo | Respuesta |
|---|---|
| Foto borrosa o números muy pequeños | Avisar al subirla y pedir otra más cercana |
| La IA inventa o confunde un número | Suma de cadenas, comparación con píxeles y revisión |
| Plano sin cotas | Método actual con referencia manual |
| Muros inclinados o curvos | No cubiertos: hoy solo se detectan líneas rectas en dos direcciones. Avisar y permitir corrección |
| Cambio de precio o retiro del modelo | Interfaz común y modelo configurable |
| Las láminas son de versiones distintas | Avisar si no coinciden y no mezclar sus medidas |

## 12. Decisiones pendientes

1. ¿Se aprueba enviar recortes de los planos a un servicio externo?
2. ¿Quién paga la lectura: la aplicación o el plan del usuario? ¿Cuál es el límite mensual?
3. ¿Qué planos se usarán para medir y quién anota sus medidas?

La fase 0 puede empezar sin las dos primeras. La fase 1 necesita la primera.

## 13. Fuentes

- [Precios de Claude](https://platform.claude.com/docs/en/about-claude/pricing)
- [Imágenes en Claude: límites y costo](https://platform.claude.com/docs/en/build-with-claude/vision)
- [Precios de OpenAI](https://developers.openai.com/api/docs/pricing)
- [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)
- [Imágenes en OpenAI: límites y costo](https://developers.openai.com/api/docs/guides/images-vision)
- [Precios de Gemini](https://aistudio.google.com/docs/pricing)
