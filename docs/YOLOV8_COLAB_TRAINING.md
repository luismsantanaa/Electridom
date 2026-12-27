# 🚀 Guía de Entrenamiento YOLOv8

## 📋 Resumen

Esta guía cubre **dos opciones** para entrenar el modelo YOLOv8 para detección de espacios arquitectónicos:

| Opción | GPU | Tiempo | Ventaja |
|--------|-----|--------|---------|
| **Local** | GTX 960M (4GB) | 1.5-2.5 horas | Sin límites de tiempo, datos privados |
| **Google Colab** | T4 (15.8GB) | 20-30 min | Más rápido, sin configuración local |

---

## 🖥️ Opción A: Entrenamiento Local (Recomendado)

### Requisitos

- ✅ Python 3.11.x (NO 3.14 — PyTorch no lo soporta aún)
- ✅ NVIDIA GPU con CUDA (GTX 960M o superior)
- ✅ ~4GB VRAM disponibles
- ✅ Dataset FloorPlanCAD en `models/training/FloorPlanCAD/`

### Paso 1: Activar entorno virtual

```powershell
cd "D:\My Repos\Git Repos\CalculadoraElectricaRD"

# Activar el entorno YOLO (ya configurado con Python 3.11.6 + PyTorch + CUDA)
.\.venv-yolo\Scripts\Activate.ps1

# Verificar que funciona
python -c "import torch; print(f'PyTorch: {torch.__version__}'); print(f'CUDA: {torch.cuda.is_available()}'); print(f'GPU: {torch.cuda.get_device_name(0) if torch.cuda.is_available() else \"N/A\"}')"
```

**Salida esperada:**
```
PyTorch: 2.5.1+cu121
CUDA: True
GPU: NVIDIA GeForce GTX 960M
```

### Paso 2: Verificar GPU limpia

> ⚠️ **Importante:** Si antes tenías `CUDA_VISIBLE_DEVICES=1` como variable de entorno del sistema, debe estar eliminada. PyTorch necesita ver la GPU en device 0.

```powershell
# Verificar que no hay override de CUDA
echo $env:CUDA_VISIBLE_DEVICES
# Debe estar vacío (no mostrar nada)

# Si muestra "1", eliminarla:
Remove-Item Env:\CUDA_VISIBLE_DEVICES -ErrorAction SilentlyContinue
```

### Paso 3: Entrenar modelo

```powershell
# Ejecutar script de entrenamiento
python -c "
from ultralytics import YOLO
import torch

# Verificar GPU
print(f'GPU: {torch.cuda.get_device_name(0)}')
print(f'VRAM: {torch.cuda.get_device_properties(0).total_mem / 1024**3:.1f} GB')

# Cargar modelo
model = YOLO('yolov8n.pt')

# Entrenar (GTX 960M: batch=4, imgsz=640)
results = model.train(
    data='models/training/FloorPlanCAD/dataset.yaml',
    epochs=50,
    imgsz=640,
    batch=4,              # GTX 960M: 4GB VRAM → batch=4
    device=0,
    project='models/training/runs',
    name='yolov8_spaces',
    exist_ok=True,
    pretrained=True,
    optimizer='auto',
    verbose=True,
    seed=42,
    # Augmentación
    hsv_h=0.015,
    hsv_s=0.7,
    hsv_v=0.4,
    degrees=10.0,
    translate=0.1,
    scale=0.5,
    flipud=0.5,
    fliplr=0.5,
    mosaic=1.0,
    mixup=0.2,
)
print('✅ Entrenamiento completado!')
"
```

**Tiempo estimado:** 1.5-2.5 horas (GTX 960M, 50 epochs)

### Paso 4: Evaluar modelo

```powershell
python -c "
from ultralytics import YOLO

# Cargar mejor modelo
model = YOLO('models/training/runs/yolov8_spaces/weights/best.pt')

# Evaluar
metrics = model.val(data='models/training/FloorPlanCAD/dataset.yaml')

print(f'mAP50:    {metrics.box.map50:.4f}')
print(f'mAP50-95: {metrics.box.map:.4f}')
"
```

### Paso 5: Copiar modelo al proyecto

```powershell
# Copiar mejores pesos a la ruta del proyecto
Copy-Item "models\training\runs\yolov8_spaces\weights\best.pt" -Destination "models\yolov8n_spaces.pt" -Force

# Verificar
Get-Item "models\yolov8n_spaces.pt" | Select-Object Name, Length
```

### Paso 6: Actualizar configuración

En `plan-service/.env`:
```env
YOLOV8_ENABLED=true
YOLOV8_MODEL_PATH=models/yolov8n_spaces.pt
```

---

## ☁️ Opción B: Google Colab (Más rápido)

### Requisitos

- ✅ Cuenta de Google (Gmail)
- ✅ Dataset FloorPlanCAD comprimido (~600MB)
- ✅ Navegador web moderno

### Paso 1: Comprimir dataset

```powershell
cd "D:\My Repos\Git Repos\CalculadoraElectricaRD"

# Comprimir el dataset
Compress-Archive -Path "models\training\FloorPlanCAD\FloorPlanCAD_YOLOv8_Full" -DestinationPath "models\training\FloorPlanCAD_YOLOv8_Full.zip" -Force

# Verificar tamaño (~600MB)
Get-Item "models\training\FloorPlanCAD_YOLOv8_Full.zip" | Select-Object Name, Length
```

### Paso 2: Subir a Google Drive

1. Ve a [drive.google.com](https://drive.google.com)
2. Crea carpeta: `YOLOv8-Training/datasets/`
3. Sube `FloorPlanCAD_YOLOv8_Full.zip`

### Paso 3: Crear Notebook en Colab

1. Ve a [colab.research.google.com](https://colab.research.google.com)
2. **Entorno de ejecución** → **Cambiar tipo** → **T4 GPU**
3. Renombra: `YOLOv8_Entrenamiento.ipynb`

### Paso 4: Código del Notebook

**Celda 1: Verificar GPU**
```python
import torch
print(f"PyTorch: {torch.__version__}")
print(f"CUDA: {torch.cuda.is_available()}")
if torch.cuda.is_available():
    print(f"GPU: {torch.cuda.get_device_name(0)}")
    print(f"VRAM: {torch.cuda.get_device_properties(0).total_mem / 1024**3:.1f} GB")
```

**Celda 2: Instalar dependencias**
```python
!pip install ultralytics -q
import ultralytics
ultralytics.checks()
```

**Celda 3: Montar Drive y descomprimir**
```python
from google.colab import drive
drive.mount('/content/drive')

import zipfile, os
dataset_zip = '/content/drive/MyDrive/YOLOv8-Training/datasets/FloorPlanCAD_YOLOv8_Full.zip'
with zipfile.ZipFile(dataset_zip, 'r') as zip_ref:
    zip_ref.extractall('/content/')
os.rename('/content/FloorPlanCAD_YOLOv8_Full', '/content/dataset')
print(f"✅ Dataset: {len(os.listdir('/content/dataset/images'))} imágenes")
```

**Celda 4: Crear dataset.yaml**
```python
import yaml
config = {
    'path': '/content/dataset',
    'train': 'images',
    'val': 'images',
    'names': {
        0: 'single_door', 1: 'double_door', 2: 'sliding_door',
        3: 'window', 4: 'bay_window', 5: 'blind_window',
        6: 'opening_symbol', 7: 'stair', 8: 'gas_stove',
        9: 'refrigerator', 10: 'washing_machine', 11: 'sofa',
        12: 'bed', 13: 'chair', 14: 'table', 15: 'bedside_cupboard',
        16: 'tv_cabinet', 17: 'half_height_cabinet', 18: 'high_cabinet',
        19: 'wardrobe', 20: 'sink', 21: 'bath', 22: 'bath_tub',
        23: 'squat_toilet', 24: 'urinal', 25: 'toilet',
        26: 'elevator', 27: 'escalator',
    }
}
with open('/content/dataset.yaml', 'w') as f:
    yaml.dump(config, f)
print(f"✅ Config: {len(config['names'])} clases")
```

**Celda 5: Entrenar**
```python
from ultralytics import YOLO
model = YOLO('yolov8n.pt')
results = model.train(
    data='/content/dataset.yaml',
    epochs=50, imgsz=640, batch=16,  # T4: batch=16
    device=0, project='/content/runs', name='yolov8_spaces',
    exist_ok=True, pretrained=True, seed=42,
    hsv_h=0.015, hsv_s=0.7, hsv_v=0.4,
    degrees=10.0, translate=0.1, scale=0.5,
    flipud=0.5, fliplr=0.5, mosaic=1.0, mixup=0.2,
)
print("✅ Entrenamiento completado!")
```

**Celda 6: Evaluar**
```python
from ultralytics import YOLO
model = YOLO('/content/runs/yolov8_spaces/weights/best.pt')
metrics = model.val(data='/content/dataset.yaml')
print(f"mAP50:    {metrics.box.map50:.4f}")
print(f"mAP50-95: {metrics.box.map:.4f}")
```

**Celda 7: Guardar en Drive**
```python
import shutil
src = '/content/runs/yolov8_spaces/weights/best.pt'
dst = '/content/drive/MyDrive/YOLOv8-Training/models/yolov8n_spaces.pt'
shutil.copy2(src, dst)
print(f"✅ Modelo guardado: {dst}")
```

### Paso 5: Descargar y copiar al proyecto

1. Descarga `yolov8n_spaces.pt` desde Google Drive
2. Cópialo a `models/yolov8n_spaces.pt`
3. Actualiza `plan-service/.env`:
   ```env
   YOLOV8_ENABLED=true
   YOLOV8_MODEL_PATH=models/yolov8n_spaces.pt
   ```

---

## 📊 Referencia de Clases (28 objetos)

| ID | Clase | Categoría |
|----|-------|-----------|
| 0-2 | single_door, double_door, sliding_door | Puertas |
| 3-5 | window, bay_window, blind_window | Ventanas |
| 6 | opening_symbol | Apertura |
| 7 | stair | Escalera |
| 8-10 | gas_stove, refrigerator, washing_machine | Electrodomésticos |
| 11-19 | sofa, bed, chair, table, etc. | Mobiliario |
| 20-25 | sink, bath, toilet, etc. | Baño |
| 26-27 | elevator, escalator | Vertical |

---

## ⚙️ Configuración por GPU

| GPU | VRAM | batch | imgsz | Tiempo (50 epochs) |
|-----|------|-------|-------|---------------------|
| GTX 960M | 4GB | 4 | 640 | 1.5-2.5 horas |
| T4 (Colab) | 15.8GB | 16 | 640 | 20-30 min |
| RTX 3060 | 12GB | 16 | 640 | ~1 hora |
| RTX 4090 | 24GB | 32 | 640 | ~20 min |

---

## ❓ Preguntas Frecuentes

### ¿Por qué Python 3.11 y no 3.14?

PyTorch aún no tiene builds oficiales para Python 3.14. Usa 3.11.x para compatibilidad con CUDA.

### ¿Cómo sé si mi GPU es compatible?

```powershell
python -c "import torch; print(torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'No GPU')"
```

### ¿Puedo interrumpir y continuar?

- **Local:** Sí, Ultralytics guarda checkpoints en `models/training/runs/yolov8_spaces/weights/`
- **Colab:** Guarda en Drive antes de que expire la sesión

### ¿Cómo aumento la precisión?

1. Más epochs: `epochs=100`
2. Más datos: agregar planos etiquetados
3. Modelo más grande: `yolov8s.pt` (22MB, ~4GB VRAM)

---

## 🔗 Enlaces Útiles

- [Ultralytics YOLOv8 Docs](https://docs.ultralytics.com)
- [PyTorch CUDA Setup](https://pytorch.org/get-started/locally/)
- [FloorPlanCAD Dataset](https://www.kaggle.com/datasets/samirshabani/architecture)

---

**Última actualización:** Septiembre 2026 — Entrenamiento local habilitado con Python 3.11.6 + PyTorch CUDA