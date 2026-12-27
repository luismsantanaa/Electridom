# Manual de usuario

La aplicación calcula la instalación eléctrica de una vivienda, casa o apartamento, con el NEC 2023, a partir de sus espacios y equipos.

> Los resultados ayudan a diseñar y revisar. Un ingeniero electricista debe validarlos antes de construir.

## 1. Tu cuenta

- **Registrarse**: nombre, usuario, correo y contraseña. Tus proyectos y planos solo los ves tú.
- **Mi cuenta**: cambia la contraseña y cierra sesiones abiertas en otros equipos.
- Si la sesión vence, entras de nuevo y vuelves a la misma pantalla.

## 2. Subir un plano (opcional)

En **Planos** sube un archivo DXF, PDF, PNG o JPG. Un DWG se exporta antes a DXF o PDF.

Revisa los espacios encontrados antes de calcular:

| Necesitas | Cómo |
|---|---|
| Corregir nombre o tipo | Elige el espacio y edítalo |
| Unir dos espacios | Marca ambos y elige **Unir** |
| Dividir uno | Elígelo, **Dividir** y traza la línea de corte |
| Enderezar una foto | **Enderezar foto** y marca las cuatro esquinas del plano |
| Corregir puertas y ventanas | En **Modelo 3D**, edita puertas y ventanas |

Una foto necesita al menos una medida conocida. Las medidas que la aplicación no puede leer con seguridad se escriben a mano; con tu permiso, puede leerlas una IA externa (OpenAI), que recibe recortes sin el cajetín.

**Calcular con este plano** lleva los espacios a la Calculadora.

## 3. Calcular

En **Calculadora**:

1. Elige casa o apartamento y el servicio que entrega la distribuidora.
2. Revisa los **ambientes**: nombre, área, piso y, si la conoces, la distancia al panel. Sin distancia se estima, y el resultado lo indica.
3. Agrega los **equipos** con los watts de su placa. En **Más datos** está el voltaje: marca **240 V** en los que lo usan (aires, calentadores, estufas, bombas).
4. Pulsa **Calcular**.

Con muchos equipos es más rápido Excel: descarga la plantilla con tus ambientes, llénala y cárgala. La plantilla actual tiene columnas nuevas; usa una recién descargada.

### Qué muestra el resultado

- **Demanda**: carga total con los factores del NEC, breaker principal y conductor de entrada.
- **Circuitos**: equipos, breaker, cable, caída de tensión y fase de cada uno. El motor usa los menos posibles: las luces y las tomas generales se reparten la carga por área; cocina y baños pueden llegar a su breaker completo con todo encendido, y los demás hasta el 80 %. Un aparato fijo pequeño va con las luces de su piso; si se conecta con enchufe, como algunos extractores, necesita su propio circuito: elige el tipo **De cocina**, para que lleve GFCI, y ponle un nombre propio en **Circuito**.
- **Protecciones**: GFCI, AFCI y puesta a tierra.
- **Unifilar**: el diagrama del panel. Se descarga como imagen (SVG) o como datos (JSON) para otros programas; en PDF va dentro del reporte.
- **Materiales**: qué comprar y cuánto puede costar en pesos. La referencia es el precio más bajo y el más alto publicados por ferreterías dominicanas; lo que ninguna publica aparece «Sin precio» y no entra en el total. Escribe tu precio y pulsa **Guardar**: queda en tu cuenta y se usa en todos tus proyectos. Las cantidades son una estimación: abajo de la lista está cómo se contaron. También sale en los reportes PDF y Excel.
- **Avisos**: rojo es un incumplimiento; amarillo, algo para revisar.

**Reporte PDF** y **Excel** contienen los mismos datos.

## 4. Guardar y comparar

**Guardar** crea un proyecto o agrega una versión a uno existente. Cada versión conserva entradas, resultados y valores de la norma, y no cambia después.

En **Proyectos**, abre uno para ver sus versiones, compararlas, descargar sus reportes o abrir una en la Calculadora y seguir desde ahí.

Las versiones de antes de diciembre de 2026 aparecen como **motor anterior**: no guardaron circuitos ni protecciones. Con **Completar el cálculo** se abren en la Calculadora; revisa el servicio, los pisos y la conexión de cada equipo, pulsa **Calcular** y **Guardar**. Queda como una versión nueva del mismo proyecto.

La Calculadora dice arriba a qué proyecto y versión pertenecen los datos, y si tienen cambios sin guardar. Desde ahí también puedes abrir otro proyecto. Al entrar empieza vacía. Si dejaste un cálculo sin guardar, pregunta si quieres continuarlo.

## 5. Ideas de la IA

Si el servidor tiene una IA configurada, dentro de una versión puedes pedir otra forma de repartir los circuitos. La IA solo propone: el motor recalcula cada idea y descarta las que incumplen la norma. Tú decides si la guardas como versión nueva.

Hay un límite diario por usuario. Se envían espacios y equipos, no tu nombre ni el del proyecto.

## 6. Valores de la norma

**Reglas NEC** muestra cada valor con su artículo. Solo un administrador o ingeniero puede cambiarlos, y debe indicar el motivo. El cambio afecta los cálculos nuevos, no los guardados.

## Problemas comunes

| Pasa esto | Haz esto |
|---|---|
| El plano queda "Procesando" | Espera unos minutos. Si sigue, avisa al administrador: el procesador de planos puede estar detenido |
| Faltan espacios en el plano | En DXF, cada espacio necesita sus paredes cerradas y su nombre dentro |
| Todos los pisos salen en uno solo | Titula cada planta en el DXF: `PLANTA ARQUITECTONICA NIVEL 1`, `NIVEL 2`… |
| El Excel no se acepta | Descarga la plantilla de nuevo y copia tus datos |
| No aparece la IA | El servidor no tiene una configurada; todo lo demás funciona igual |
