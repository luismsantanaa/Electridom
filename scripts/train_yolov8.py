"""
YOLOv8 Training Script - Robust & Resumable
=============================================
GTX 960M (4GB VRAM) optimized configuration.

Usage:
    python scripts/train_yolov8.py              # Start new training
    python scripts/train_yolov8.py --resume     # Resume from last checkpoint
"""

import os
import sys
import argparse

# CRITICAL: Clear CUDA_VISIBLE_DEVICES BEFORE importing torch
# GTX 960M is device 0, but system may have CUDA_VISIBLE_DEVICES=1
if 'CUDA_VISIBLE_DEVICES' in os.environ:
    print(f"[WARN] Removing CUDA_VISIBLE_DEVICES={os.environ['CUDA_VISIBLE_DEVICES']}")
    del os.environ['CUDA_VISIBLE_DEVICES']

import torch

def check_gpu():
    """Verify GPU is available and has enough VRAM."""
    if not torch.cuda.is_available():
        print("[ERROR] CUDA not available. Check PyTorch installation.")
        sys.exit(1)
    
    gpu_name = torch.cuda.get_device_name(0)
    vram_gb = torch.cuda.get_device_properties(0).total_memory / 1024**3
    
    print(f"[OK] GPU: {gpu_name}")
    print(f"[OK] VRAM: {vram_gb:.1f} GB")
    
    if vram_gb < 3.5:
        print("[WARN] Low VRAM. Reducing batch size to 2.")
        return 2
    elif vram_gb < 6:
        return 4  # GTX 960M: 4GB → batch=4
    else:
        return 16  # T4/RTX: batch=16

def check_dataset():
    """Verify dataset structure and YAML config."""
    dataset_root = "models/training/FloorPlanCAD/FloorPlanCAD_YOLOv8_Full"
    yaml_path = "models/training/FloorPlanCAD/dataset.yaml"
    
    if not os.path.isfile(yaml_path):
        print(f"[ERROR] Dataset YAML not found: {yaml_path}")
        sys.exit(1)
    
    images_dir = os.path.join(dataset_root, "images")
    labels_dir = os.path.join(dataset_root, "labels")
    
    if not os.path.isdir(images_dir):
        print(f"[ERROR] Images directory not found: {images_dir}")
        sys.exit(1)
    
    if not os.path.isdir(labels_dir):
        print(f"[ERROR] Labels directory not found: {labels_dir}")
        sys.exit(1)
    
    n_images = len([f for f in os.listdir(images_dir) if f.endswith(('.png', '.jpg'))])
    n_labels = len([f for f in os.listdir(labels_dir) if f.endswith('.txt')])
    
    print(f"[OK] Dataset: {n_images} images, {n_labels} labels")
    
    if abs(n_images - n_labels) > 10:
        print(f"[WARN] Image/label count mismatch: {n_images} vs {n_labels}")
    
    return yaml_path

def get_next_run_dir(base="models/training/runs"):
    """Get next available run directory (avoids overwriting)."""
    os.makedirs(base, exist_ok=True)
    existing = [d for d in os.listdir(base) if d.startswith("yolov8_spaces")]
    if not existing:
        return os.path.join(base, "yolov8_spaces")
    
    # Find highest number
    nums = []
    for d in existing:
        parts = d.split("_")
        if len(parts) > 2 and parts[-1].isdigit():
            nums.append(int(parts[-1]))
        elif d == "yolov8_spaces":
            nums.append(0)
    
    next_num = max(nums) + 1 if nums else 1
    return os.path.join(base, f"yolov8_spaces_{next_num}")

def train(resume=False):
    """Run YOLOv8 training with error handling."""
    from ultralytics import YOLO
    
    # Pre-flight checks
    batch_size = check_gpu()
    yaml_path = check_dataset()
    
    # Model and output paths
    model_path = "yolov8n.pt"  # Nano model (small, fast)
    run_dir = get_next_run_dir()
    
    # Resume logic
    if resume:
        # Find last checkpoint
        runs_base = "models/training/runs"
        all_runs = sorted([d for d in os.listdir(runs_base) if d.startswith("yolov8_spaces")])
        if all_runs:
            last_run = os.path.join(runs_base, all_runs[-1])
            last_weights = os.path.join(last_run, "weights", "last.pt")
            if os.path.isfile(last_weights):
                model_path = last_weights
                run_dir = last_run
                print(f"[RESUME] From: {last_weights}")
            else:
                print("[WARN] No checkpoint found. Starting fresh.")
        else:
            print("[WARN] No previous runs found. Starting fresh.")
    
    print(f"\n{'='*60}")
    print(f"YOLOv8 TRAINING - GTX 960M")
    print(f"{'='*60}")
    print(f"Model:    {model_path}")
    print(f"Dataset:  {yaml_path}")
    print(f"Output:   {run_dir}")
    print(f"Batch:    {batch_size}")
    print(f"Epochs:   50")
    print(f"Image:    640x640")
    print(f"{'='*60}\n")
    
    # Load model
    model = YOLO(model_path)
    
    # Train with GTX 960M optimized settings
    # Note: GTX 960M (CC 5.0) does NOT support BFloat16, must disable AMP
    try:
        results = model.train(
            data=yaml_path,
            epochs=30,             # 30 epochs (enough for good results)
            imgsz=416,             # 416 instead of 640 = ~2x faster
            batch=batch_size,
            device=0,
            project="models/training/runs",
            name=os.path.basename(run_dir),
            exist_ok=True,
            pretrained=True,
            optimizer="AdamW",     # AdamW avoids MuSGD BF16 bug on older GPUs
            verbose=True,
            seed=42,
            amp=False,             # GTX 960M: no BF16 support, disable AMP
            # Resume support
            resume=resume,
            # Augmentation (architectural plans specific)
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
            # Memory optimization for 4GB VRAM
            cache=False,  # Don't cache images (saves VRAM)
            workers=2,    # Reduce workers to save RAM
        )
        
        print(f"\n{'='*60}")
        print("TRAINING COMPLETE!")
        print(f"{'='*60}")
        print(f"Best weights: {run_dir}/weights/best.pt")
        print(f"Last weights: {run_dir}/weights/last.pt")
        print(f"\nTo use the model:")
        print(f"  Copy {run_dir}/weights/best.pt → models/yolov8n_spaces.pt")
        print(f"{'='*60}")
        
        return True
        
    except torch.cuda.OutOfMemoryError:
        print("\n[ERROR] GPU out of memory!")
        print("Try: Reduce batch size or image size")
        return False
        
    except KeyboardInterrupt:
        print("\n[INTERRUPTED] Training stopped by user.")
        print(f"Checkpoint saved at: {run_dir}/weights/last.pt")
        print("Resume with: python scripts/train_yolov8.py --resume")
        return False
        
    except Exception as e:
        print(f"\n[ERROR] Training failed: {e}")
        import traceback
        traceback.print_exc()
        return False

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="YOLOv8 Training Script")
    parser.add_argument("--resume", action="store_true", help="Resume from last checkpoint")
    args = parser.parse_args()
    
    success = train(resume=args.resume)
    sys.exit(0 if success else 1)