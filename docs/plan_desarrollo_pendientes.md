# Plan de desarrollo: completar los pendientes

Fecha: 26 de diciembre de 2026
Punto de partida: `main` en `94aab4a`

## 1. Resumen

**Objetivo:** que cualquier vivienda pase por el flujo completo (plano → espacios → cargas → circuitos → protecciones → unifilar → reporte), que el resultado quede guardado y que no dependa de los datos de una casa en particular.

El trabajo se divide en ocho fases. Las cuatro primeras son la base; las demás se apoyan en ellas.

| Fase | Resultado | Tamaño | Depende de |
|---|---|---|---|
| 0. Norma y viviendas de prueba | Saber contra qué se comprueba cada cálculo | Pequeño | — |
| 1. Base segura | Sesión obligatoria, dueño de cada dato, migraciones que funcionan | Mediano | — |
| 2. Motor para cualquier vivienda | Cálculo correcto con distintos servicios, equipos y tamaños | Grande | 0 |
| 3. Proyectos completos | Guardar, reabrir y comparar corridas | Mediano | 1 y 2 |
| 4. Protecciones y unifilar | GFCI/AFCI, validación y diagrama de tus proyectos | Grande | 3 |
| 5. Planos y 3D | Unir espacios, fotos en ángulo, 3D completo | Grande | 1 |
| 6. Cálculo con IA | Propuesta de la IA comparada con la del motor | Mediano | 4 |
| 7. Publicación | Entorno de prueba, monitoreo y usuarios reales | Mediano | 1 a 4 |

La fase 5 no depende del motor, así que puede avanzar en paralelo o moverse de lugar.

### Por qué este orden

- **La norma va primero.** Hoy el código declara NEC 2020 en unas partes y NEC 2023 en otras, y varios valores dicen `TODO_RIE`. Sin una referencia, no se puede afirmar que un cálculo es correcto.
- **La base segura va antes de guardar más datos.** Agregar el dueño y las migraciones después obligaría a corregir datos ya guardados.
- **El motor va antes de guardar corridas.** El formato guardado debe incluir desde el inicio el tipo de servicio y los equipos de 240 V.
- **Las protecciones y el unifilar necesitan circuitos guardados.** Por eso hoy no funcionan con proyectos reales.
- **La IA va casi al final.** Solo sirve si hay un resultado confiable con el cual compararla.

## 2. Qué impide hoy usarlo en cualquier vivienda

Revisado en el código y en la base de datos local.

| Límite actual | Consecuencia | Fase |
|---|---|---|
| Un solo voltaje por proyecto, 120 V por defecto | No representa el servicio de 120/240 V; estufas, secadoras y aires se calculan mal | 2 |
| La tabla de conductores llega a 4 AWG (85 A) y solo tiene cobre | Un circuito mayor se queda sin cable adecuado | 2 |
| El alimentador usa otra tabla, fija en el código, que termina en 150 mm² | Por encima de 200 A siempre propone la misma sección, aunque no alcance | 2 |
| Los circuitos se dividen por espacio, no por equipo | Una cocina con muchos equipos sale en un solo circuito enorme | 2 |
| No se crean los circuitos obligatorios de una vivienda | Faltan los de cocina, lavandería y baño si nadie los escribe | 2 |
| El programa no distingue equipos fijos, motores ni cargas que no coinciden | Factores de demanda generales, sin las reglas de cada equipo | 2 |
| Los tramos de demanda de vivienda se aplican a toda instalación | Una oficina recibiría una reducción que no le toca | 2 |
| Toda el área cuenta para la iluminación general | Garajes y terrazas abiertas se cobran como área habitable | 2 |
| El breaker principal se escribe a mano (100 A por defecto) | La puesta a tierra puede salir para otro servicio | 2 |
| Los proyectos usan un ID de texto; circuitos y protecciones, uno numérico | El unifilar y las protecciones no pueden abrir un proyecto real | 3 y 4 |
| Los planos tienen un campo de proyecto que la pantalla no usa | No se sabe a qué proyecto pertenece un plano | 3 |
| Proyectos, planos y cálculos responden sin sesión | Cualquiera con acceso al servidor puede verlos | 1 |

## 3. Alcance

**Incluye:** casas de uno o varios niveles, apartamentos individuales y viviendas con servicio monofásico de 2 o 3 hilos o trifásico.

**Queda para una etapa posterior:** edificios con varios medidores, locales comerciales y oficinas. El formato guardado debe permitirlos, pero no se calculan en este plan. Si se elige uno de esos tipos, el programa debe avisar que no está cubierto en vez de aplicar reglas de vivienda.

## 4. Reglas para todo el plan

1. **Ningún valor de una casa concreta en el código.** Los valores de norma van en tablas con su edición y artículo; los del usuario, en su proyecto.
2. **Cada resultado explica su origen:** regla, artículo y datos usados.
3. **Si falta un dato, se avisa.** No se inventa ni se presenta como comprobado.
4. **Un solo motor.** Calculadora, proyectos, reporte, unifilar e IA usan los mismos servicios.
5. **Las versiones guardadas no cambian** cuando se corrige una fórmula. Cada una registra la versión del motor y de la norma.
6. **Pruebas antes de subir:** unitarias, E2E del backend, frontend y las viviendas de prueba de la fase 0.
7. **Entregas pequeñas**, una rama por bloque, cada una utilizable por sí sola.

## 5. Fases

### Fase 0: norma y viviendas de prueba

- [ ] Confirmar la edición del NEC y el reglamento dominicano que aplican (ver decisión 1). **Falta:** se usa NEC 2023 completo; falta confirmar el reglamento dominicano con el ingeniero.
- [ ] Hacer una tabla de reglas: valor, artículo, edición y quién la validó. **Falta:** la tabla existe con valor, artículo y edición; falta quién la validó.
- [x] Unificar las referencias a la norma en código, reporte y pantallas.
- [x] Preparar las viviendas de prueba con su resultado calculado a mano.

| Vivienda de prueba | Qué comprueba |
|---|---|
| Apartamento pequeño, 120 V, 2 hilos | Mínimos obligatorios y pocas cargas |
| Casa de un nivel, 120/240 V, estufa de gas | Caso más común |
| Casa de dos niveles con varios aires | Repartir circuitos por piso y balancear fases |
| Casa grande con estufa, secadora y calentador eléctricos | Equipos de 240 V y sus factores |
| Casa con bomba, piscina y cargador de vehículo | Motores, exteriores y cargas continuas |
| Vivienda con servicio trifásico 120/208 V | Tres fases y balance |
| Vivienda sin lista de consumos | Resultado mínimo solo con las áreas |

El escenario `casa-dos-niveles` sirve como ejemplo adicional, no como referencia: sus resultados salieron del mismo programa.

**Termina cuando:** un ingeniero electricista aprueba la tabla de reglas y los resultados esperados.

### Fase 1: base segura

**Backend**
- [x] Exigir sesión en proyectos, planos, dibujos, cálculos, IA, unifilar y protecciones.
- [x] Cerrar el servicio de planos para que solo lo use el backend.
- [x] Registrar el dueño de cada proyecto y plano; cada usuario ve solo lo suyo.
- [x] Decidir a quién pertenecen los proyectos y planos que ya existen.
- [x] Reparar las migraciones: deben crear una base vacía y reconocer una existente. El CI debe usarlas en lugar de crear las tablas directamente.
- [x] Corregir el error 500 del listado de reglas normativas.
- [x] Actualizar dependencias con avisos de seguridad en backend y servicio de planos.

**Frontend**
- [x] Enviar la sesión en todas las llamadas, incluidas imágenes y descargas.
- [x] Volver a la misma página después de iniciar sesión de nuevo.
- [x] Mostrar y cerrar las sesiones abiertas (la ruta ya existe).

**Limpieza**
- [x] Retirar `modelado`, `exports` y el proveedor de IA de ejemplo si la fase 3 los reemplaza. `modelado` responde «creado exitosamente» sin guardar nada.
- [x] Revisar los servicios de cálculo que nadie usa desde la API (selectividad, cortocircuito, validación y motor de reglas) y decidir cuáles se conectan en la fase 4.
- [x] Eliminar el `backend/docker-compose.yml` obsoleto.

**Termina cuando:** sin sesión no se obtiene ningún dato, un usuario no puede abrir lo de otro y una base vacía se crea solo con migraciones.

### Fase 2: motor para cualquier vivienda

**2A. Servicio eléctrico**
- [x] Reemplazar «voltaje y fases» por el tipo de servicio: 120 V, 120/240 V y 120/208 V trifásico.
- [x] Indicar por equipo si usa 120 V, 240 V o tres fases.
- [x] Repartir los circuitos entre las fases y mostrar el desbalance.
- [x] Calcular alimentador y caída de tensión según el servicio.

**2B. Equipos**
- [x] Ampliar los datos del equipo: cantidad, tensión, potencia de placa, consumo real, fijo o portátil, motor y carga continua.
- [x] Separar la potencia de placa (circuitos) del consumo real (kWh).
- [x] Ofrecer un catálogo editable de equipos comunes, con valores de referencia claramente marcados.
- [x] Actualizar la plantilla de Excel y seguir aceptando la actual.

**2C. Demanda de vivienda**
- [x] Incluir las cargas mínimas de cocina y lavandería.
- [x] Aplicar reglas propias a cocinas, secadoras, equipos fijos, motores y climatización.
- [x] Contar solo la mayor cuando dos cargas no trabajan a la vez, como calefacción y aire.
- [x] Separar área habitable de garajes y terrazas abiertas.
- [x] Aplicar los tramos solo a viviendas.

**2D. Circuitos**
- [x] Crear los circuitos obligatorios de cocina, lavandería y baño.
- [x] Dar circuito propio a los equipos que lo requieren.
- [x] Dividir por equipo y capacidad cuando un espacio supere un circuito normal.
- [x] Permitir que el usuario mueva equipos entre circuitos.

**2E. Conductores, breakers y tierra**
- [x] Completar la tabla de conductores en cobre y aluminio, desde 14 AWG hasta los tamaños de un alimentador.
- [x] Usar una sola tabla para circuitos y alimentador.
- [x] Aplicar correcciones por temperatura y cantidad de conductores.
- [x] Aumentar la sección cuando la caída de tensión pase el límite, en vez de solo avisar.
- [x] Calcular el breaker principal y usarlo en la puesta a tierra.
- [x] Mostrar un error claro cuando ningún conductor alcance.

**Termina cuando:** las siete viviendas de prueba dan el resultado aprobado y ninguna propone un breaker mayor que la capacidad de su cable.

### Fase 3: proyectos completos

**Backend**
- [x] Guardar la corrida completa en la versión: servicio, espacios, equipos, demanda, circuitos, alimentador y tierra.
- [x] Enlazar cada versión con el plano usado.
- [x] Registrar versión del motor y de la norma.
- [x] Mantener legibles las versiones ya guardadas.

**Frontend**
- [x] Guardar desde la Calculadora en un proyecto nuevo o existente.
- [x] Reabrir una versión, modificarla y guardarla como otra.
- [x] Conservar un borrador si se cierra la página.
- [x] Mostrar circuitos, alimentador y tierra en el detalle del proyecto.
- [x] Comparar dos versiones.
- [x] Editar nombre y descripción; archivar y restaurar.
- [x] Descargar el reporte de cualquier versión.

**Termina cuando:** un usuario guarda una corrida, cierra sesión, la reabre, cambia un equipo y compara ambas versiones.

### Fase 4: protecciones y unifilar

**Backend**
- [x] Usar los circuitos guardados de cada versión en vez de las tablas numéricas separadas.
- [x] Elegir GFCI y AFCI según el espacio y el equipo, con su artículo.
- [x] Validar breaker, conductor, caída, balance y circuitos obligatorios.
- [x] Generar el unifilar desde esos mismos datos.
- [x] Pantalla y permisos para administrar reglas normativas, aplicadas por igual a Calculadora y Proyectos.

**Frontend**
- [x] Pestaña de protecciones con recálculo por circuito y del proyecto.
- [x] Lista de errores y advertencias con enlace al circuito afectado.
- [x] Unifilar abierto desde el proyecto, sin escribir un número a mano.
- [ ] Descarga en PDF y JSON, e inclusión en el reporte. **Falta:** está en el reporte PDF; no hay descarga en JSON.

**Termina cuando:** el unifilar, las protecciones y el reporte muestran los mismos circuitos y capacidades en todas las viviendas de prueba.

### Fase 5: planos y 3D

**Lectura**
- [x] Unir y dividir espacios en cualquier tipo de plano, no solo en fotos.
- [x] Enderezar fotos en ángulo marcando cuatro esquinas cuando no se ve el marco.
- [x] Incluir Tesseract en la imagen Docker del servicio de planos.
- [ ] Medir la precisión con planos de distintas viviendas y formatos. **Falta:** no hay planos de otras viviendas para medir.

**3D**
- [x] Ventanas, escaleras y espesor de muros.
- [x] Editor de puertas y ventanas.
- [x] Sombras, cotas visibles y vista por nivel.
- [x] Preparar el modelo al procesar el plano, o mostrar el avance la primera vez.

El detalle está en `plan_mejoras_lectura_fotos_3d.md`, fase 5.

**Termina cuando:** al menos diez planos de viviendas distintas se convierten en espacios correctos con una revisión corta, y los DXF actuales no cambian.

### Fase 6: cálculo con IA

- [x] Enviar a la IA los datos de la versión guardada, con límite de costo y aviso de privacidad.
- [x] Pasar su propuesta por el mismo validador de la fase 4.
- [x] Guardarla separada del cálculo del motor.
- [x] Mostrar ambas lado a lado con las diferencias marcadas.
- [x] Permitir aceptar cambios uno por uno.

**La IA propone; nunca reemplaza el cálculo por su cuenta.** Sin clave configurada, el resto del programa debe funcionar igual.

**Termina cuando:** una propuesta que incumple una regla aparece marcada y no se puede aplicar sin corregirla.

### Fase 7: publicación

- [x] Configuración de producción: secretos, copias de seguridad y restauración probada.
- [ ] Entorno de prueba actualizado desde `main`; producción solo con aprobación manual. **Falta:** la publicación manual está lista; falta un servidor.
- [x] Tablero de Grafana con errores, tiempos y planos fallidos.
- [x] Prueba completa del flujo en el navegador dentro del CI.
- [x] Subir la cobertura del backend al 60 %.
- [ ] Prueba con al menos tres técnicos y viviendas distintas de las usadas al desarrollar. **Falta:** necesita personas.
- [ ] Actualizar manual de usuario, `README.md` y `ESTADO_PROYECTO.md`. **Falta:** faltó `ESTADO_PROYECTO.md`, que tiene cambios sin guardar del usuario.

**Termina cuando:** tres técnicos completan una vivienda propia sin ayuda y se corrige lo que los detuvo.

### Opcionales

Solo se hacen si las pruebas con usuarios muestran que hacen falta: YOLOv8, archivos SVG, varias empresas en un mismo sistema, edificios con varios medidores, e inversor o planta eléctrica como fuente de respaldo.

## 6. Primeras entregas

1. Tabla de reglas y viviendas de prueba (fase 0).
2. Migraciones reparadas y probadas en el CI (fase 1).
3. Sesión obligatoria y dueño de los datos (fase 1).
4. Tipo de servicio y equipos de 240 V (fase 2A y 2B).
5. Tablas de conductores completas y breaker principal (fase 2E).

Las entregas 1 y 2 pueden avanzar a la vez. La validación del ingeniero no detiene la fase 1.

## 7. Riesgos

| Riesgo | Respuesta |
|---|---|
| La norma local difiere del NEC usado | Reglas en tablas con edición; cambiar valores sin tocar el código |
| Un resultado parece definitivo sin serlo | Mostrar advertencias y exigir revisión de un profesional en el reporte |
| Ajustar el motor a una sola casa | Siete viviendas de prueba y planos nuevos en la fase 7 |
| Las migraciones dañan datos existentes | Copia de seguridad y ensayo sobre una copia antes de aplicarlas |
| Cambiar fórmulas altera proyectos viejos | Versiones guardadas sin recalcular |
| Costo o caída del servicio de IA | Límites, y funcionamiento completo sin ella |

## 8. Decisiones pendientes

1. **¿Qué norma se aplica?** El ministerio publica el R-003 como reglamento vigente. Hay menciones de un código de construcción de 2026 con un volumen eléctrico, pero no se confirmaron en una fuente oficial. Recomendación: preguntar al MIVHED y, mientras tanto, trabajar con una sola edición del NEC.
2. **¿Quién valida los cálculos?** Hace falta un ingeniero electricista para cerrar las fases 0 y 2.
3. **¿Quién puede ver un proyecto?** Recomendación: solo su dueño; compartir se agrega después.
4. **¿Dónde se publicará?** Se necesita antes de la fase 7.

## 9. Dónde quedó cada pendiente

| Pendiente | Fase |
|---|---|
| Unifilar, protecciones y validación | 4 |
| Calcular con IA | 6 |
| Guardar y reabrir cálculos | 3 |
| Reglas normativas: error 500 / pantalla | 1 / 4 |
| Historial de exportaciones | 3, reemplazado por los reportes de cada versión |
| Servicio 120/240 V, división de circuitos y equipos fijos | 2 |
| Validación con norma e ingeniero | 0 |
| 3D completo, unir espacios, fotos en ángulo, aviso del 3D y Tesseract | 5 |
| Rutas sin sesión y dependencias | 1 |
| Publicación, Grafana, cobertura y usuarios reales | 7 |
| YOLOv8, SVG y varias empresas | Opcionales |

## 10. Fuentes

- [MIVHED: reglamentos técnicos](https://mivhed.gob.do/catalogo-de-servicios/enlaces-y-recursos/direccion-de-normas-y-reglamentaciones/descargar-reglamentos-tecnicos/)
- [MOPC: reglamentos](https://portalweb.mopc.gob.do/dgrs/reglamentos/)
- [EC&M: circuitos adicionales en viviendas](https://www.ecmweb.com/national-electrical-code/qa/article/20901729/code-qa-additional-branch-circuit-requirements-for-dwelling-units)
- [EC&M: cálculo de cargas en viviendas](https://www.ecmweb.com/national-electrical-code/code-basics/article/21212489/dwelling-load-calculations-per-the-national-electrical-code)

Las guías sirven para orientar el plan. Los valores finales deben salir del texto oficial de la norma.
