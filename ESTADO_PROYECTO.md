# Estado del proyecto: Calculadora Eléctrica RD

**Última actualización:** 27 de diciembre de 2026

## Resumen

La aplicación calcula la instalación eléctrica completa de una vivienda según el NEC 2023: desde el plano o una plantilla de Excel hasta los circuitos, las protecciones, el unifilar, los materiales y los reportes. El código del [plan de desarrollo](docs/plan_desarrollo_pendientes.md) está terminado.

**Los resultados son preliminares.** Ningún ingeniero electricista ha validado todavía los valores ni la agrupación de circuitos. No deben usarse para comprar ni construir.

## Qué hace hoy

| Área | Estado |
|---|---|
| **Cálculo** | Un solo motor (versión 2) para casa o apartamento, con servicio de 120, 120/240 o 120/208 V. Demanda, circuitos, protecciones GFCI y AFCI, alimentador, puesta a tierra y balance de fases |
| **Materiales** | Lista de compra con precios de referencia de ferreterías dominicanas y precios propios de cada usuario |
| **Proyectos** | Versiones completas que se guardan, reabren y comparan. Las del motor anterior se pueden completar |
| **Planos** | DXF, PDF, JPG, JPEG, PNG, WEBP y TIFF. Los DWG se deben convertir antes. Editor de espacios, enderezado de fotos y visor 2D |
| **3D** | Modelo de la vivienda con puertas, ventanas y equipos |
| **IA (opcional)** | Lectura de cotas en fotos e ideas para agrupar circuitos, que el motor revisa antes de mostrarlas |
| **Reportes** | PDF y Excel; unifilar en SVG y JSON |
| **Reglas** | Los valores de la norma se consultan, y un administrador o ingeniero puede cambiarlos |

## Arquitectura

| Parte | Tecnología | Código |
|---|---|---|
| `backend/` | NestJS 11, TypeScript, TypeORM | 22,300 líneas |
| `frontend/` | React 19, Vite, TypeScript, Tailwind, Fabric.js, D3.js, three.js | 15,000 líneas |
| `plan-service/` | Python 3.12, FastAPI, Celery, ezdxf, OpenCV, Tesseract | 12,900 líneas |
| `infrastructure/` | Docker Compose, respaldos, Prometheus y Grafana | |

Los datos están en PostgreSQL 16 con PostGIS, Redis y MinIO. El plan-service solo atiende al backend.

- **Motor de cálculo:** `backend/src/modules/dwelling/engine/`. Los valores del NEC están únicamente en `nec-2023.ts`.
- **Materiales y precios:** `backend/src/modules/dwelling/materials/`.
- **Base de datos:** solo cambia con migraciones, que el backend aplica al iniciar. No hace falta cargar datos iniciales.

## Pruebas

| Conjunto | Resultado |
|---|---|
| Backend, unitarias | 546, con 67 % de las instrucciones cubiertas |
| Backend, E2E | 65 |
| Frontend | 104 |
| Plan-service | 356 |
| Navegador | Un recorrido completo: cuenta, plano, cálculo, guardado, reapertura y comparación |

El [CI](docs/CI_CD_PIPELINE.md) corre todo en cada envío a `main`. También levanta la configuración de producción, hace un respaldo, comprueba que se puede restaurar y revisa las dependencias. La publicación de imágenes es manual.

## Pendiente

### De código

- **Límite de intentos de inicio de sesión y registro.** No actúa: la librería espera los tiempos en milisegundos y están escritos en segundos. Debe corregirse antes de publicar la aplicación.
- **Avisos del monitoreo.** Las alertas existen, pero no se envían a ningún correo ni chat.

### Necesita personas, datos o un servidor

- [ ] Un ingeniero electricista que valide los valores, la agrupación de circuitos y el reglamento dominicano.
- [ ] Pruebas con al menos tres técnicos.
- [ ] Planos de otras viviendas, para medir la precisión de lectura.
- [ ] Un servidor para el entorno de prueba y producción. Los pasos están en [PRODUCCION.md](docs/PRODUCCION.md).

### Opcional, a futuro

- Entrenar YOLOv8, solo si se procesan muchas imágenes escaneadas de baja calidad ([guía](docs/YOLOV8_COLAB_TRAINING.md)).
- Leer archivos SVG.
- Varias empresas en un mismo sistema, edificios con varios medidores, e inversor o planta eléctrica como respaldo.

## Historia

| Fecha | Etapa |
|---|---|
| Julio de 2026 | Migración V2: de Angular a React 19 y de MariaDB a PostgreSQL 16; nace el plan-service |
| Septiembre de 2026 | Sprint 21: exportación del unifilar y más formatos de imagen |
| Diciembre de 2026 | Lectura de fotos, modelo 3D, motor único NEC 2023, proyectos privados, producción, materiales y precios |

## Documentación

- [Guía rápida](docs/GUIA_RAPIDA.md) y [manual de usuario](docs/MANUAL_USUARIO.md)
- [Configuración](docs/CONFIGURATION.md), [producción](docs/PRODUCCION.md) y [CI](docs/CI_CD_PIPELINE.md)
- [Plan de desarrollo](docs/plan_desarrollo_pendientes.md) y [plan de fotos y 3D](docs/plan_mejoras_lectura_fotos_3d.md)
- [Instrucciones para agentes](AGENTS.md)
