"""Motor del editor automático de porrismo.

Dos modos:
- Plantilla: copia los cortes exactos, la música y el cierre con logo de un edit
  de referencia, y llena cada plano con la toma más parecida del material nuevo.
  Si el material es horizontal y la plantilla vertical, recorta siguiendo a la
  deportista; además iguala los colores a los de la plantilla.
- Libre: detecta los beats de una canción y corta cada N beats eligiendo las
  mejores escenas según referencias (imágenes / videos / texto), movimiento y nitidez.
"""
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field

import cv2
import librosa
import numpy as np
import open_clip
import torch
from PIL import Image

IMG_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
FPS_OUT = 30          # fps del video final
SAMPLE_FPS = 5        # cuántos fotogramas por segundo se analizan
GAP = 0.4             # separación mínima (s) entre clips elegidos del mismo video
ENDCARD_MAX_S = 15.0  # un cierre propio en video se corta a esta duración

# Lo que se busca cuando no hay referencias ni descripción.
DEFAULT_PROMPTS = [
    "cheerleaders doing a stunt, lifting a flyer high in the air",
    "cheerleading pyramid",
    "cheerleader basket toss, flyer flying in the air",
    "cheerleader doing a high jump toe touch",
    "cheerleader tumbling backflip",
    "cheerleading team dancing in sync",
]


def _noop(*_a, **_k):
    pass


def _device():
    return "cuda" if torch.cuda.is_available() else "cpu"


# --------------------------------------------------------------------- CLIP
_clip = None


def load_clip():
    global _clip
    if _clip is None:
        dev = _device()
        model, _, preprocess = open_clip.create_model_and_transforms(
            "ViT-B-32", pretrained="laion2b_s34b_b79k", device=dev)
        model.eval()
        tok = open_clip.get_tokenizer("ViT-B-32")
        _clip = (model, preprocess, tok, dev)
    return _clip


@torch.no_grad()
def embed_images(pils):
    if not pils:
        return np.zeros((0, 512), np.float32)
    model, pre, _, dev = load_clip()
    out = []
    for i in range(0, len(pils), 64):
        batch = torch.stack([pre(im) for im in pils[i:i + 64]]).to(dev)
        with torch.autocast(dev, enabled=(dev == "cuda")):
            e = model.encode_image(batch)
        e = e.float()
        e /= e.norm(dim=-1, keepdim=True)
        out.append(e.cpu().numpy())
    return np.concatenate(out)


@torch.no_grad()
def embed_texts(texts):
    if not texts:
        return np.zeros((0, 512), np.float32)
    model, _, tok, dev = load_clip()
    e = model.encode_text(tok(texts).to(dev)).float()
    e /= e.norm(dim=-1, keepdim=True)
    return e.cpu().numpy()


# ------------------------------------------- detector de postura (esqueleto)
_det = None
MOVES = ["parada de manos / rueda", "patada / split", "salto", "giro"]


def load_detector():
    global _det
    if _det is None:
        from torchvision.models.detection import (KeypointRCNN_ResNet50_FPN_Weights,
                                                  keypointrcnn_resnet50_fpn)
        dev = _device()
        m = keypointrcnn_resnet50_fpn(weights=KeypointRCNN_ResNet50_FPN_Weights.DEFAULT)
        _det = (m.to(dev).eval(), dev)
    return _det


@torch.no_grad()
def person_poses(frames):
    """Postura de la persona principal en cada fotograma BGR:
    dict(box=[x1,y1,x2,y2], kp=(17,2)) en píxeles del fotograma, o None."""
    m, dev = load_detector()
    out = []
    for i in range(0, len(frames), 4):
        chunk = frames[i:i + 4]
        batch = [torch.from_numpy(cv2.cvtColor(f, cv2.COLOR_BGR2RGB)).permute(2, 0, 1).float().div(255).to(dev)
                 for f in chunk]
        for r in m(batch):
            keep = r["scores"] > 0.6
            if keep.any():
                b = r["boxes"][keep].cpu().numpy()
                s = r["scores"][keep].cpu().numpy()
                k = r["keypoints"][keep].cpu().numpy()[:, :, :2]
                j = int(np.argmax((b[:, 2] - b[:, 0]) * (b[:, 3] - b[:, 1]) * s))   # la más grande
                out.append(dict(box=b[j], kp=k[j]))
            else:
                out.append(None)
    return out


def trick_features(poses):
    """Para cada muestra: (invertida, pierna arriba, en el aire, giro), cada una 0..1.
    Puntos COCO: 5/6 hombros, 11/12 caderas, 15/16 tobillos."""
    n = len(poses)
    inv, leg, air, dyn = (np.zeros(n) for _ in range(4))
    hips, Ts, rel = np.full(n, np.nan), np.full(n, np.nan), [None] * n
    Hs = np.full(n, np.nan)
    for i, p in enumerate(poses):
        if p is None:
            continue
        kp, (x1, y1, x2, y2) = p["kp"], p["box"]
        H = max(y2 - y1, x2 - x1, 1.0)
        head, sh, hip = kp[0, 1], kp[[5, 6], 1].mean(), kp[[11, 12], 1].mean()
        ank_top = kp[[15, 16], 1].min()
        # boca abajo: pies sobre los hombros o cabeza bajo la cadera
        inv[i] = np.clip(max(sh - ank_top, head - hip) / H * 2, 0, 1)
        leg[i] = np.clip((hip - ank_top) / H * 2.5, 0, 1)     # un pie por encima de la cadera
        hips[i], Hs[i] = hip, H
        # tamaño del torso (hombros→cadera): no cambia al abrir brazos, sí al acercarse
        Ts[i] = max(float(np.linalg.norm(kp[[5, 6]].mean(0) - kp[[11, 12]].mean(0))), 1.0)
        rel[i] = (kp - kp[[11, 12]].mean(0)) / H              # forma del cuerpo respecto a la cadera
    # salto: la cadera sube y vuelve a bajar en poco tiempo (más alta que antes Y que después).
    # Acercarse a la cámara o un zoom mueven la cadera en un solo sentido, así que no cuentan.
    win = max(2, int(0.6 * SAMPLE_FPS))
    for i in range(1, n - 1):
        if np.isnan(hips[i]) or inv[i] > 0.3:
            continue
        before, after = hips[max(0, i - win):i], hips[i + 1:i + win + 1]
        if np.all(np.isnan(before)) or np.all(np.isnan(after)):
            continue
        T = np.nanmedian(Ts[max(0, i - win):i + win + 1])     # torso típico (robusto a errores)
        rise = min(np.nanmax(before), np.nanmax(after)) - hips[i]
        air[i] = np.clip(rise / T * 1.5, 0, 1)                # subir ~2/3 del torso = salto claro
    # giro: la mayoría de los puntos del cuerpo cambian de lugar (mediana, no media: ignora ruido)
    for i in range(1, n):
        if rel[i] is not None and rel[i - 1] is not None:
            d = np.median(np.linalg.norm(rel[i] - rel[i - 1], axis=1))
            dyn[i] = np.clip((d - 0.05) * 5, 0, 1)
    return inv, leg, air, dyn


# ------------------------------------------------- separar persona del fondo
_seg = None


def load_segmenter():
    global _seg
    if _seg is None:
        from torchvision.models.segmentation import DeepLabV3_ResNet50_Weights, deeplabv3_resnet50
        dev = _device()
        m = deeplabv3_resnet50(weights=DeepLabV3_ResNet50_Weights.DEFAULT)
        _seg = (m.to(dev).eval(), dev)
    return _seg


@torch.no_grad()
def person_masks(frames, max_side=640):
    """Máscara 0..1 de 'persona' para cada fotograma BGR (a resolución reducida)."""
    m, dev = load_segmenter()
    h, w = frames[0].shape[:2]
    s = max_side / max(h, w)
    sw, sh = int(w * s) // 8 * 8, int(h * s) // 8 * 8
    mean = torch.tensor([0.485, 0.456, 0.406], device=dev).view(1, 3, 1, 1)
    std = torch.tensor([0.229, 0.224, 0.225], device=dev).view(1, 3, 1, 1)
    out = []
    for i in range(0, len(frames), 4):
        x = np.stack([cv2.cvtColor(cv2.resize(f, (sw, sh), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
                      for f in frames[i:i + 4]])
        x = torch.from_numpy(x).to(dev).permute(0, 3, 1, 2).float().div(255)
        x = (x - mean) / std
        with torch.autocast(dev, enabled=(dev == "cuda")):
            logits = m(x)["out"]
        prob = logits.float().softmax(1)[:, 15]          # clase 15 = persona
        out.extend(prob.cpu().numpy())
    return out


def _main_person(mask):
    """Deja solo la figura más grande (la deportista), con borde suave."""
    binary = (mask > 0.5).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(binary, 8)
    if n > 2:
        keep = (labels == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))).astype(np.uint8)
        keep = cv2.dilate(keep, np.ones((9, 9), np.uint8))
        mask = mask * keep
    return mask


def darken_background(src, dst, segments, amount, progress=_noop):
    """Oscurece todo menos a la deportista. segments = [(nº de fotogramas, oscurecer?)]
    en el orden del video (el cierre con logo va con oscurecer=False)."""
    cap = cv2.VideoCapture(src)
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    enc = subprocess.Popen([_ffmpeg(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                            "-s", f"{W}x{H}", "-r", str(FPS_OUT), "-i", "-", "-c:v", "libx264",
                            "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", dst],
                           stdin=subprocess.PIPE)
    total = sum(n for n, _ in segments)
    sigma = max(1.5, H / 500)
    erode_k = np.ones((max(3, H // 200) | 1,) * 2, np.uint8)   # encoge el borde hacia dentro
    done = 0
    try:
        for n, dark in segments:
            frames = []
            for _ in range(n):
                ok, f = cap.read()
                if not ok:
                    break
                frames.append(f)
            if not frames:
                break
            if not dark or amount <= 0:
                for f in frames:
                    enc.stdin.write(f.tobytes())
            else:
                prev = None              # se reinicia en cada corte para no arrastrar la máscara
                for i in range(0, len(frames), 8):
                    chunk = frames[i:i + 8]
                    for f, m in zip(chunk, person_masks(chunk)):
                        m = cv2.resize(_main_person(m), (W, H), interpolation=cv2.INTER_LINEAR)
                        m = np.clip((m - 0.35) / 0.3, 0, 1).astype(np.float32)   # borde más definido
                        m = cv2.erode(m, erode_k)
                        m = cv2.GaussianBlur(m, (0, 0), sigma)
                        if prev is not None:
                            m = 0.6 * m + 0.4 * prev     # suaviza parpadeos entre fotogramas
                        prev = m
                        factor = (m + (1 - m) * (1 - amount))[..., None]
                        enc.stdin.write((f.astype(np.float32) * factor).clip(0, 255).astype(np.uint8).tobytes())
            done += len(frames)
            progress(0.9 + 0.08 * done / total, desc="Oscureciendo el fondo")
    finally:
        cap.release()
        enc.stdin.close()
        enc.wait()
    if enc.returncode != 0:
        raise RuntimeError("Falló al oscurecer el fondo.")


# ------------------------------------------------------------------ helpers
def pct(x):
    """Convierte valores a percentiles 0..1 (robusto a escalas distintas)."""
    x = np.asarray(x, float)
    if len(x) < 2 or np.allclose(x, x[0]):
        return np.full(len(x), 0.5)
    return x.argsort().argsort() / (len(x) - 1)


def _to_pil(frame, max_side=320):
    h, w = frame.shape[:2]
    s = max_side / max(h, w)
    small = cv2.resize(frame, (max(1, int(w * s)), max(1, int(h * s))), interpolation=cv2.INTER_AREA)
    return Image.fromarray(cv2.cvtColor(small, cv2.COLOR_BGR2RGB))


def _open(path):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError(f"No se pudo abrir el video: {os.path.basename(path)}")
    fps = cap.get(cv2.CAP_PROP_FPS)
    if not fps or fps != fps or fps > 300:
        fps = 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    return cap, fps, total


def _ffmpeg():
    exe = shutil.which("ffmpeg")
    if not exe:
        raise RuntimeError("No se encontró ffmpeg en el PATH.")
    return exe


def _has_audio(path):
    probe = shutil.which("ffprobe")
    if not probe:
        return True
    r = subprocess.run([probe, "-v", "error", "-select_streams", "a", "-show_entries",
                        "stream=index", "-of", "csv=p=0", path], capture_output=True, text=True)
    return bool(r.stdout.strip())


def load_audio(path, sr=22050):
    """Carga el audio de cualquier archivo (mp3, wav, mp4...) pasando por ffmpeg."""
    tmp = tempfile.mkdtemp()
    try:
        wav = os.path.join(tmp, "a.wav")
        subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", path, "-vn", "-ac", "1",
                        "-ar", str(sr), wav], check=True)
        y, _ = librosa.load(wav, sr=sr, mono=True)
        return y, sr
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# --------------------------------------------------------------------- color
def lab_stats(pils):
    """Media y desviación de cada canal LAB de un conjunto de imágenes."""
    px = np.concatenate([np.asarray(p, np.float32).reshape(-1, 3) / 255 for p in pils])
    lab = cv2.cvtColor(px[:, None, :], cv2.COLOR_RGB2LAB)[:, 0, :]
    return lab.mean(0), lab.std(0) + 1e-6


def write_grade_lut(src, dst, path, strength=1.0, n=33):
    """LUT 3D (.cube) que lleva los colores del material (src) a los de la plantilla (dst)."""
    (ms, ss), (md, sd) = src, dst
    lin = np.linspace(0, 1, n, dtype=np.float32)
    b, g, r = np.meshgrid(lin, lin, lin, indexing="ij")          # r varía más rápido
    rgb = np.stack([r.ravel(), g.ravel(), b.ravel()], 1)
    lab = cv2.cvtColor(rgb[:, None, :], cv2.COLOR_RGB2LAB)[:, 0, :]
    ratio = np.clip(sd / ss, 0.5, 2.5)
    new = (lab - ms) * ratio + md
    new = lab + strength * (new - lab)
    out = np.clip(cv2.cvtColor(new[:, None, :].astype(np.float32), cv2.COLOR_LAB2RGB)[:, 0, :], 0, 1)
    with open(path, "w") as f:
        f.write(f"LUT_3D_SIZE {n}\n")
        for v in out:
            f.write(f"{v[0]:.5f} {v[1]:.5f} {v[2]:.5f}\n")


# ------------------------------------------------------------ video análisis
@dataclass
class VideoInfo:
    path: str
    name: str
    duration: float
    size: tuple            # (ancho, alto) ya rotado
    times: np.ndarray
    emb: np.ndarray
    motion: np.ndarray
    sharp: np.ndarray
    cx: np.ndarray         # centro horizontal de la deportista (0..1) por muestra
    bx: np.ndarray         # bordes izq/der de la deportista (0..1) por muestra, (n, 2)
    trick: np.ndarray      # qué tanto parece una pirueta (0..1) por muestra
    move: list             # nombre del movimiento reconocido por muestra ("" si es pose)
    crop_w: int = 0        # ancho del recorte vertical en px (0 = sin recorte)
    lab: tuple = None      # estadísticas de color del material
    score: np.ndarray = None


def _smooth_cx(cx):
    cx = np.asarray(cx, float)
    if len(cx) >= 5:
        pad = np.pad(cx, 2, mode="edge")
        cx = np.median(np.lib.stride_tricks.sliding_window_view(pad, 5), axis=1)
    return cx


def analyze_video(path, progress=_noop, p0=0.0, p1=1.0, out_aspect=None):
    """out_aspect = ancho/alto del video final; si el material es más ancho, se
    analiza (y luego se recorta) solo la franja donde está la deportista."""
    cap, fps, total = _open(path)
    step = max(1, int(round(fps / SAMPLE_FPS)))
    name = os.path.basename(path)
    times, motion, sharp, embs, cxs, bxs, poses, color_pils = [], [], [], [], [], [], [], []
    full = []   # 1 = cuerpo entero dentro del cuadro, 0 = cortado por arriba/abajo, nan = no se ve
    st = dict(prev=None, size=None, crop_w=0, last_cx=0.5)
    buf = []

    def flush():
        if not buf:
            return
        ps = person_poses(buf)
        poses.extend(ps)
        pils = []
        for f, p in zip(buf, ps):
            fh, w = f.shape[:2]
            if p is not None:
                cx = float((p["box"][0] + p["box"][2]) / 2 / w)
                bxs.append((p["box"][0] / w, p["box"][2] / w))
                full.append(1.0 if p["box"][1] > 0.005 * fh and p["box"][3] < 0.985 * fh else 0.0)
            else:
                full.append(np.nan)
                cx = st["last_cx"]
                bxs.append((cx, cx))
            st["last_cx"] = cx
            cxs.append(cx)
            if st["crop_w"]:
                h, w = f.shape[:2]
                cw = int(round(h * out_aspect))
                x0 = int(np.clip(cx * w - cw / 2, 0, w - cw))
                f = f[:, x0:x0 + cw]
            pil = _to_pil(f)
            sharp.append(cv2.Laplacian(cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2GRAY), cv2.CV_64F).var())
            pils.append(pil)
        color_pils.extend(pils[::4])
        embs.append(embed_images(pils))
        buf.clear()

    idx = 0
    while cap.grab():
        if idx % step == 0:
            ok, frame = cap.retrieve()
            if ok:
                if st["size"] is None:
                    h, w = frame.shape[:2]
                    st["size"] = (w, h)
                    if out_aspect and w / h > out_aspect * 1.05:
                        st["crop_w"] = int(round(h * out_aspect)) & ~1
                g = cv2.cvtColor(cv2.resize(frame, (128, 72), interpolation=cv2.INTER_AREA),
                                 cv2.COLOR_BGR2GRAY).astype(np.float32)
                motion.append(np.nan if st["prev"] is None else float(np.mean(np.abs(g - st["prev"]))))
                st["prev"] = g
                h, w = frame.shape[:2]
                s = 480 / max(h, w)
                buf.append(cv2.resize(frame, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA))
                times.append(idx / fps)
                if len(buf) >= 32:
                    flush()
                    progress(p0 + (p1 - p0) * min(1.0, idx / total), desc=f"Analizando {name}")
        idx += 1
    cap.release()
    flush()
    if len(times) < 3:
        raise RuntimeError(f"El video {name} es demasiado corto o no se pudo leer.")
    motion = np.array(motion)
    motion[0] = motion[1]
    motion = np.convolve(motion, np.ones(3) / 3, mode="same")   # suavizado
    feats = np.stack(trick_features(poses), 1)                  # (n, 4)
    feats = np.stack([np.convolve(c, np.ones(3) / 3, mode="same") for c in feats.T], 1)
    trick = np.clip(feats.max(1), 0, 1)
    times = np.array(times)
    # Agrupa muestras seguidas en piruetas y les pone nombre según su rasgo principal
    # (prioridad: boca abajo > pierna arriba > salto > giro).
    full = np.array(full)
    move, tricks, cut_tricks, i = [""] * len(trick), [], [], 0
    while i < len(trick):
        if trick[i] <= 0.35:
            i += 1
            continue
        j = i
        while j + 1 < len(trick) and trick[j + 1] > 0.35:
            j += 1
        peak = feats[i:j + 1].max(0)
        label = next((MOVES[k] for k in range(3) if peak[k] > 0.4), MOVES[3])
        seg_full = full[i:j + 1]
        frac = float(np.nanmean(seg_full)) if not np.all(np.isnan(seg_full)) else 0.0
        info = dict(t0=float(times[i]), t1=float(times[j]) + 1 / SAMPLE_FPS,
                    strength=float(trick[i:j + 1].max()) * frac, label=label, full=frac)
        if frac >= 0.6:
            for k in range(i, j + 1):
                move[k] = label
            tricks.append(info)
        else:
            # Se sale del cuadro (pies o cabeza cortados): no se usa como pirueta.
            trick[i:j + 1] = 0
            cut_tricks.append(info)
        i = j + 1
    v = VideoInfo(path, name, idx / fps, st["size"], times, np.concatenate(embs),
                  motion, np.array(sharp), _smooth_cx(cxs), np.array(bxs), trick, move,
                  st["crop_w"], lab_stats(color_pils[:60]))
    v.tricks = tricks
    v.cut_tricks = cut_tricks
    return v


def video_frames(path, every_s=1.0, max_frames=300):
    cap, fps, _ = _open(path)
    step = max(1, int(round(fps * every_s)))
    pils, idx = [], 0
    while cap.grab() and len(pils) < max_frames:
        if idx % step == 0:
            ok, f = cap.retrieve()
            if ok:
                pils.append(_to_pil(f))
        idx += 1
    cap.release()
    return pils


def detect_cuts(path, sample_every=None):
    """Detecta cortes duros: un salto grande de un solo fotograma respecto a sus vecinos.
    Funciona aunque todas las tomas tengan el mismo fondo.
    Devuelve fps, nº de fotogramas, índices de corte, brillo por fotograma, tamaño y
    muestras [(índice, PIL)] cada `sample_every` fotogramas (para CLIP)."""
    cap, fps, _ = _open(path)
    prev, d, bright, samples, size, i = None, [], [], [], None, 0
    while True:
        ok, f = cap.read()
        if not ok:
            break
        if size is None:
            size = (f.shape[1], f.shape[0])
        g = cv2.cvtColor(cv2.resize(f, (48, 48), interpolation=cv2.INTER_AREA),
                         cv2.COLOR_BGR2GRAY).astype(np.float32)
        d.append(0.0 if prev is None else float(np.mean(np.abs(g - prev))))
        bright.append(float(g.mean()))
        prev = g
        if sample_every and i % sample_every == 0:
            samples.append((i, _to_pil(f)))
        i += 1
    cap.release()
    d = np.array(d)
    med = float(np.median(d)) if len(d) else 0.0
    cuts = []
    for k in range(1, len(d)):
        nb = max(d[k - 1], d[k + 1] if k + 1 < len(d) else 0.0)
        if d[k] > max(6.0, 4 * med) and d[k] > 2.5 * nb and (not cuts or k - cuts[-1] >= 0.2 * fps):
            cuts.append(k)
    return fps, len(d), cuts, np.array(bright), size, samples


def detect_pacing(path):
    """Ritmo de corte de un video editado: devuelve beats por corte (o None)."""
    fps, n, cuts, _, _, _ = detect_cuts(path)
    shots = np.diff([0] + cuts + [n]) / fps
    if len(shots) < 3:
        return None, "sin cortes suficientes"
    if not _has_audio(path):
        return None, "sin audio"
    y, sr = load_audio(path)
    tempo = float(np.atleast_1d(librosa.beat.beat_track(y=y, sr=sr)[0])[0])
    if tempo <= 0:
        return None, "sin ritmo"
    med = float(np.median(shots))
    bpc = int(np.clip(round(med * tempo / 60), 1, 8))
    return bpc, f"plano medio {med:.2f}s a {tempo:.0f} BPM → {bpc} beats/corte"


# ----------------------------------------------------------------- plantilla
@dataclass
class Template:
    path: str
    fps: float
    size: tuple
    shots: list            # [(fotograma_inicio, fotograma_fin)] de los planos a llenar
    shot_emb: np.ndarray   # (n_planos, 512) cómo se ve cada plano
    endcard: tuple         # (inicio, fin) del cierre con logo, o None
    energy: list           # energía de la música en cada plano
    lab: tuple = None      # estadísticas de color de la plantilla


def analyze_template(path):
    step = 6
    fps, n, cuts, bright, size, samples = detect_cuts(path, sample_every=step)
    bounds = [0] + cuts + [n]
    shots = [(bounds[i], bounds[i + 1]) for i in range(len(bounds) - 1)]
    endcard = None
    a, b = shots[-1]
    # Cierre: último plano oscuro y corto (logo sobre negro).
    if len(shots) > 1 and bright[a:b].mean() < 50 and (b - a) / fps < 3:
        endcard = shots.pop()
    embs = embed_images([p for _, p in samples])
    idxs = np.array([i for i, _ in samples])
    shot_emb = []
    for a, b in shots:
        m = (idxs >= a) & (idxs < b)
        e = embs[m].mean(0) if m.any() else embs[np.abs(idxs - (a + b) / 2).argmin()]
        shot_emb.append(e / (np.linalg.norm(e) + 1e-9))
    energy = [1.0] * len(shots)
    if _has_audio(path):
        y, sr = load_audio(path)
        rms = librosa.feature.rms(y=y)[0]
        rt = librosa.times_like(rms, sr=sr)
        energy = [float(rms[(rt >= a / fps) & (rt < b / fps)].mean()) if ((rt >= a / fps) & (rt < b / fps)).any()
                  else 0.0 for a, b in shots]
    end = endcard[0] if endcard else n
    lab = lab_stats([p for i, p in samples if i < end])
    return Template(path, fps, size, shots, np.array(shot_emb), endcard, energy, lab)


# ------------------------------------------------------------------- música
def analyze_music(path, start=0.0, max_dur=0.0):
    y, sr = load_audio(path)
    tempo, beats = librosa.beat.beat_track(y=y, sr=sr, units="time")
    tempo = float(np.atleast_1d(tempo)[0])
    beats = np.asarray(beats)
    beats = beats[beats >= start]
    if max_dur and max_dur > 0 and len(beats):
        beats = beats[beats <= beats[0] + max_dur]
    if len(beats) < 4:
        raise RuntimeError("No se detectó suficiente ritmo en la canción (o el tramo elegido es muy corto).")
    rms = librosa.feature.rms(y=y)[0]
    rt = librosa.times_like(rms, sr=sr)

    def energy(a, b):
        m = (rt >= a) & (rt < b)
        return float(rms[m].mean()) if m.any() else 0.0

    return tempo, beats, energy


def make_slots(beats, bpc, vary, energy):
    """Divide la canción en tramos (inicio_beat, fin_beat, energía)."""
    last = len(beats) - 1
    seg = [energy(beats[i], beats[min(i + bpc, last)]) for i in range(last)]
    med = float(np.median(seg)) or 1e-9
    slots, i = [], 0
    while i < last:
        n = bpc
        if vary:
            e = energy(beats[i], beats[min(i + bpc, last)])
            if e < 0.7 * med:
                n = bpc * 2          # parte tranquila: planos más largos
            elif e > 1.3 * med and bpc >= 2:
                n = bpc // 2         # parte intensa: cortes más rápidos
        j = min(i + n, last)
        if 0 < last - j < max(1, bpc // 2):
            j = last                 # no dejar un trocito suelto al final
        slots.append((i, j, energy(beats[i], beats[j])))
        i = j
    return slots


# ---------------------------------------------------------------- selección
def score_videos(videos, ref_img, ref_txt, w_ref, w_mov, w_sharp, w_trick=3.0):
    emb = np.concatenate([v.emb for v in videos])
    parts = []
    if len(ref_img):
        sims = emb @ ref_img.T
        k = min(3, sims.shape[1])
        parts.append(pct(np.sort(sims, axis=1)[:, -k:].mean(1)))
    if len(ref_txt):
        parts.append(pct((emb @ ref_txt.T).max(1)))
    ref = np.mean(parts, axis=0) if parts else np.full(len(emb), 0.5)
    mov = pct(np.concatenate([v.motion for v in videos]))
    sh = pct(np.concatenate([v.sharp for v in videos]))
    trick = np.concatenate([v.trick for v in videos])   # sin percentil: si no hay piruetas, queda bajo
    wsum = (w_ref + w_mov + w_sharp + w_trick) or 1.0
    total = (w_ref * ref + w_mov * mov + w_sharp * sh + w_trick * trick) / wsum
    o = 0
    for v in videos:
        v.score = total[o:o + len(v.times)]
        o += len(v.times)


def _best_window(v, score, d, blocked):
    n = len(v.times)
    dt = (v.times[1] - v.times[0]) if n > 1 else 1.0 / SAMPLE_FPS
    w = max(1, int(round(d / dt)))
    if w > n:
        return None
    cs = np.concatenate([[0.0], np.cumsum(score)])
    cb = np.concatenate([[0], np.cumsum(blocked)])
    a = np.arange(n - w + 1)
    mean = (cs[a + w] - cs[a]) / w
    ok = ((cb[a + w] - cb[a]) == 0) & (v.times[a] + d <= v.duration - 0.05)
    if not ok.any():
        return None
    mean[~ok] = -1
    b = int(mean.argmax())
    return float(mean[b]), float(v.times[b])


def _crop_for(v, start, dur):
    if not v.crop_w:
        return None
    m = (v.times >= start) & (v.times <= start + dur)
    cx = float(np.median(v.cx[m])) if m.any() else float(v.cx[np.abs(v.times - start).argmin()])
    w = v.size[0]
    x0 = int(np.clip(cx * w - v.crop_w / 2, 0, w - v.crop_w)) & ~1
    return v.crop_w, x0


def select_clips(videos, slot_frames, slot_energy, order, slot_scores=None, max_speed=2.0,
                 fwd_frac=1.0):
    """fwd_frac = parte del plano que se ve hacia adelante (con rewind 3× es 3/4)."""
    """slot_scores(k) -> lista de arrays de puntaje por video para el plano k (o None)."""
    blocked = {id(v): np.zeros(len(v.times), int) for v in videos}
    picks, reused = {}, False
    for v in videos:   # piruetas cortadas por el cuadro: no usarlas en ningún plano
        for tr in getattr(v, "cut_tricks", []):
            blocked[id(v)][(v.times >= tr["t0"] - 0.6) & (v.times <= tr["t1"] + 0.3)] = 1

    # 1) Cada pirueta entera va a uno de los planos más largos (la más fuerte al más largo),
    #    centrada en el plano. Así no se parte ni se desordena.
    tricks = sorted(((t, v) for v in videos for t in getattr(v, "tricks", [])),
                    key=lambda tv: -tv[0]["strength"])
    long_slots = [k for k in sorted(range(len(slot_frames)), key=lambda k: -slot_frames[k])
                  if slot_frames[k] / FPS_OUT >= 0.5]
    for tr, v in tricks:
        # Una pirueta sale entera o no sale: reservamos también la preparación (0,6 s antes)
        # para que ningún plano de pose muestre "va a saltar" y se corte.
        blocked[id(v)][(v.times >= tr["t0"] - 0.6) & (v.times <= tr["t1"] + 0.3)] = 1
    free_long = list(long_slots)
    for tr, v in tricks:
        need = (tr["t1"] - tr["t0"]) + 0.3          # la pirueta + un margen antes y después
        # el plano más largo libre donde quepa (acelerando como mucho al doble)
        k = next((k for k in free_long if slot_frames[k] / FPS_OUT * fwd_frac * max_speed >= need), None)
        if k is None:
            continue
        free_long.remove(k)
        d = slot_frames[k] / FPS_OUT
        c = (tr["t0"] + tr["t1"]) / 2
        t = float(np.clip(c - d / 2, 0, max(0.0, v.duration - d - 0.05)))
        i0 = int(np.searchsorted(v.times, t))
        s = float(np.mean(v.score[i0:i0 + max(1, int(d * SAMPLE_FPS))])) if len(v.score) else 1.0
        picks[k] = [s, v, t, d, (tr["t0"], tr["t1"])]
        lo, hi = min(t, tr["t0"]), max(t + d, tr["t1"])
        blocked[id(v)][(v.times >= lo - GAP) & (v.times <= hi + GAP)] = 1

    # 2) El resto de planos: la mejor toma disponible (parecido a la plantilla, etc.).
    for k in sorted(range(len(slot_frames)), key=lambda k: -slot_frames[k]):
        if k in picks:
            continue
        d = slot_frames[k] / FPS_OUT
        scores = slot_scores(k) if slot_scores else [v.score for v in videos]
        best = None
        for attempt in range(2):
            for v, sc in zip(videos, scores):
                r = _best_window(v, sc, d, blocked[id(v)])
                if r and (best is None or r[0] > best[0]):
                    best = (r[0], v, r[1])
            if best or attempt:
                break
            for b in blocked.values():   # se acabó el material: permitir repetir
                b[:] = 0
            reused = True
        if best is None:
            raise RuntimeError("Los videos son más cortos que los planos pedidos. Usa menos beats por corte.")
        s, v, t = best
        picks[k] = [s, v, t, d, None]
        blocked[id(v)][(v.times >= t - GAP) & (v.times <= t + d + GAP)] = 1

    if order == "plantilla":       # cada plano ya eligió la toma que más se le parece
        assign = [(picks[k], k) for k in range(len(slot_frames))]
    elif order == "cronologico":
        ps = sorted(picks.values(), key=lambda p: p[2])
        assign = list(zip(ps, range(len(slot_frames))))
    else:  # mejores escenas en las partes más fuertes de la canción
        ps = sorted(picks.values(), key=lambda p: -p[0])
        assign = list(zip(ps, sorted(range(len(slot_frames)), key=lambda k: -slot_energy[k])))

    clips = [None] * len(slot_frames)
    for (s, v, t, d, trick_c), k in assign:
        nd = slot_frames[k] / FPS_OUT
        c = t + d / 2
        start = float(np.clip(c - nd / 2, 0, max(0.0, v.duration - nd - 0.05)))
        m = (v.times >= start) & (v.times <= start + nd)
        moves = [mv for mv, ok in zip(v.move, m) if ok and mv]
        move = max(set(moves), key=moves.count) if moves else "pose"
        clips[k] = dict(path=v.path, name=v.name, start=start, frames=slot_frames[k], score=s,
                        crop=_crop_for(v, start, nd), grade=True, move=move,
                        trick_c=trick_c, duration=v.duration)
    return clips, reused


# ------------------------------------------------------------------- render
def _out_size(w, h):
    if w >= h:
        H = min(h, 1080)
        W = round(w * H / h)
    else:
        W = min(w, 1080)
        H = round(h * W / w)
    return W - W % 2, H - H % 2


def render(clips, audio, audio_t0, out_path, size, fade=True, grade=None, darken=0.0, progress=_noop):
    """grade = ((mu, sd) del material, (mu, sd) objetivo) para igualar colores, o None."""
    ff = _ffmpeg()
    W, H = size
    tail = (f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,"
            f"setsar=1,fps={FPS_OUT},tpad=stop_mode=clone:stop=-1")
    tmp = tempfile.mkdtemp(prefix="porrismo_")
    try:
        if grade:
            write_grade_lut(grade[0], grade[1], os.path.join(tmp, "grade.cube"))
        lst = os.path.join(tmp, "list.txt")
        with open(lst, "w", encoding="utf-8") as fl:
            for i, c in enumerate(clips):
                progress(0.6 + 0.35 * i / len(clips), desc=f"Cortando clip {i + 1}/{len(clips)}")
                part = os.path.join(tmp, f"{i:04d}.mp4")
                vf = ""
                if c.get("crop"):
                    cw, x0 = c["crop"]
                    vf += f"crop={cw}:ih:{x0}:0,"
                if grade and c.get("grade"):
                    vf += "lut3d=grade.cube,"
                enc = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                       "-pix_fmt", "yuv420p", part]
                sp = c.get("speed", 1.0)
                if c.get("rewind"):
                    # adelante (acelerado si hace falta) y luego rebobinado rápido, con grano tipo VHS
                    k = c["rewind"]
                    base = vf + tail.replace(",tpad=stop_mode=clone:stop=-1", "")
                    fc = (f"[0:v]setpts=(PTS-STARTPTS)/{sp:.4f},{base},split[a][b];"
                          f"[b]reverse,setpts=PTS/{k},eq=contrast=1.12:saturation=1.3,"
                          f"noise=alls=14:allf=t[r];"
                          f"[a][r]concat=n=2:v=1:a=0,fps={FPS_OUT},tpad=stop_mode=clone:stop=-1[out]")
                    cmd = [ff, "-y", "-loglevel", "error", "-ss", f"{c['start']:.3f}",
                           "-t", f"{c['src_len']:.3f}", "-i", c["path"], "-filter_complex", fc,
                           "-map", "[out]", "-frames:v", str(c["frames"])] + enc
                elif c.get("image"):
                    # imagen fija (cierre con logo): se repite durante todo el plano
                    cmd = [ff, "-y", "-loglevel", "error", "-loop", "1", "-i", c["path"],
                           "-frames:v", str(c["frames"]), "-vf", vf + tail] + enc
                else:
                    speed = f"setpts=(PTS-STARTPTS)/{sp:.4f}," if sp > 1.01 else ""
                    cmd = [ff, "-y", "-loglevel", "error", "-ss", f"{c['start']:.3f}",
                           "-i", c["path"], "-frames:v", str(c["frames"]), "-vf", speed + vf + tail] + enc
                subprocess.run(cmd, check=True, cwd=tmp)
                fl.write(f"file '{part.replace(os.sep, '/')}'\n")
        total = sum(c["frames"] for c in clips) / FPS_OUT
        video_in = ["-f", "concat", "-safe", "0", "-i", lst]
        if darken > 0:
            joined, dark = os.path.join(tmp, "joined.mp4"), os.path.join(tmp, "dark.mp4")
            subprocess.run([ff, "-y", "-loglevel", "error"] + video_in + ["-c", "copy", joined], check=True)
            darken_background(joined, dark, [(c["frames"], bool(c.get("grade"))) for c in clips],
                              darken, progress)
            video_in = ["-i", dark]
        progress(0.98, desc="Uniendo con la música")
        cmd = [ff, "-y", "-loglevel", "error"] + video_in + [
               "-ss", f"{audio_t0:.3f}", "-i", audio, "-t", f"{total:.3f}",
               "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k"]
        if fade:
            fd = min(1.5, total / 4)
            cmd += ["-af", f"afade=t=out:st={total - fd:.3f}:d={fd:.3f}"]
        subprocess.run(cmd + ["-movflags", "+faststart", out_path], check=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return total


# ------------------------------------------------------------------ principal
def _load_refs(refs, description):
    ref_pils = []
    for r in refs:
        if os.path.splitext(r)[1].lower() in IMG_EXT:
            ref_pils.append(Image.open(r).convert("RGB"))
        else:
            ref_pils += video_frames(r)
    ref_img = embed_images(ref_pils)
    texts = [t.strip() for t in description.replace("\n", ",").split(",") if t.strip()]
    return ref_img, texts, ref_pils


def make_edit(videos, music, out_path, refs=(), description="", beats_per_cut=2,
              copy_pacing=True, vary=True, max_dur=60.0, music_start=0.0,
              w_ref=1.0, w_mov=1.0, w_sharp=0.5, order="cronologico",
              template=None, use_endcard=True, w_shot=1.0, match_color=True, w_trick=3.0,
              rewind=True, rewind_speed=3, darken=0.35, endcard_file=None, endcard_dur=3.0,
              progress=_noop):
    """endcard_file = imagen o video propio que se pone al final de cada edit (en vez del
    cierre de la plantilla); endcard_dur = cuántos segundos se muestra si es imagen."""
    log = []
    progress(0.0, desc="Cargando modelo de visión")
    load_clip()
    refs = [r for r in refs if not template or os.path.abspath(r) != os.path.abspath(template)]

    progress(0.03, desc="Analizando referencias")
    ref_img, texts, ref_pils = _load_refs(refs, description)
    if not texts and not len(ref_img) and not template:
        texts = DEFAULT_PROMPTS
        log.append("Sin referencias: busco stunts, pirámides, saltos y acrobacias.")
    ref_txt = embed_texts(texts)
    log.append(f"Referencias: {len(refs)} archivo(s), {len(ref_pils)} imagen(es)/fotograma(s), "
               f"{len(texts)} descripción(es).")

    # ---- Estructura del edit: plantilla o beats de la canción
    tpl = None
    if template:
        progress(0.05, desc="Analizando la plantilla")
        tpl = analyze_template(template)
        f = lambda fr: round(fr / tpl.fps * FPS_OUT)
        slot_frames = [f(b) - f(a) for a, b in tpl.shots]
        slot_energy = tpl.energy
        cuts_s = ", ".join(f"{b / tpl.fps:.2f}" for _, b in tpl.shots[:-1])
        log.append(f"Plantilla {os.path.basename(template)}: {len(tpl.shots)} planos, cortes en {cuts_s} s"
                   + (f", cierre con logo de {(tpl.endcard[1] - tpl.endcard[0]) / tpl.fps:.2f} s"
                      if tpl.endcard else ", sin cierre detectado") + ".")
        if music:
            audio, audio_t0, fade = music, float(music_start), True
            log.append("Música: la canción que subiste (en vez de la de la plantilla).")
        elif _has_audio(template):
            audio, audio_t0, fade = template, 0.0, False
            log.append("Música: la de la plantilla.")
        else:
            raise RuntimeError("La plantilla no tiene audio: sube una canción.")
        out_size = _out_size(*tpl.size)
    else:
        if not music:
            raise RuntimeError("Sube una canción o elige una plantilla.")
        if copy_pacing:
            pacing = []
            for r in refs:
                if os.path.splitext(r)[1].lower() not in IMG_EXT:
                    bpc, info = detect_pacing(r)
                    log.append(f"Ritmo de corte de {os.path.basename(r)}: {info}")
                    if bpc:
                        pacing.append(bpc)
            if pacing:
                beats_per_cut = int(round(np.median(pacing)))
                log.append(f"→ Uso {beats_per_cut} beats por corte (copiado de las referencias).")
        progress(0.06, desc="Detectando el ritmo de la canción")
        tempo, beats, energy = analyze_music(music, music_start, max_dur)
        slots = make_slots(beats, int(beats_per_cut), vary, energy)
        t0 = float(beats[0])
        fr = [round((b - t0) * FPS_OUT) for b in beats]
        pairs = [(fr[j] - fr[i], e) for i, j, e in slots if fr[j] - fr[i] > 0]
        slot_frames = [p[0] for p in pairs]
        slot_energy = [p[1] for p in pairs]
        audio, audio_t0, fade = music, t0, True
        log.append(f"Canción: {tempo:.0f} BPM, {len(beats)} beats desde {t0:.1f}s, {len(slot_frames)} cortes.")
        out_size = None

    # ---- Material
    aspect = out_size[0] / out_size[1] if out_size else None
    infos = []
    n = len(videos)
    for i, p in enumerate(videos):
        infos.append(analyze_video(p, progress, 0.08 + 0.45 * i / n, 0.08 + 0.45 * (i + 1) / n, aspect))
    score_videos(infos, ref_img, ref_txt, w_ref, w_mov, w_sharp, w_trick)
    for v in infos:
        found, seg = [], []
        for t, mv in list(zip(v.times, v.move)) + [(None, "")]:
            if mv:
                seg.append((t, mv))
            elif seg:
                names = [m for _, m in seg]
                found.append(f"{max(set(names), key=names.count)} ({seg[0][0]:.1f}–{seg[-1][0]:.1f}s)")
                seg = []
        log.append(f"Piruetas reconocidas en {v.name}: " + (", ".join(found) if found else "ninguna"))
        for tr in v.cut_tricks:
            log.append(f"  Descartada: {tr['label']} ({tr['t0']:.1f}–{tr['t1']:.1f}s) — el cuerpo se sale "
                       f"del cuadro (solo {tr['full'] * 100:.0f}% del tiempo se ve completo).")
    if out_size is None:
        out_size = _out_size(*infos[0].size)
    cropped = [v.name for v in infos if v.crop_w]
    if cropped:
        log.append(f"Recorte vertical siguiendo a la deportista en: {', '.join(cropped)}.")

    slot_scores = None
    if tpl is not None and order == "plantilla":
        all_emb = np.concatenate([v.emb for v in infos])
        lens = np.cumsum([0] + [len(v.times) for v in infos])

        def slot_scores(k):
            sim = pct(all_emb @ tpl.shot_emb[k])
            base = np.concatenate([v.score for v in infos])
            tot = (w_shot * sim + base) / (w_shot + 1)
            return [tot[lens[i]:lens[i + 1]] for i in range(len(infos))]

    progress(0.55, desc="Eligiendo las mejores escenas")
    k_rw = int(rewind_speed)
    fwd_frac = k_rw / (k_rw + 1) if rewind else 1.0
    clips, reused = select_clips(infos, slot_frames, slot_energy, order, slot_scores,
                                 max_speed=2.0, fwd_frac=fwd_frac)
    if reused:
        log.append("Aviso: no alcanzó el material para no repetir escenas; algunas se repiten.")

    for c in clips:
        if c.get("trick_c") is None:
            continue
        d = c["frames"] / FPS_OUT
        fwd = d * fwd_frac                          # tiempo de pantalla hacia adelante
        t0, t1 = c["trick_c"]
        need = (t1 - t0) + 0.3                      # pirueta completa + margen
        sp = float(np.clip(need / fwd, 1.0, 2.0))   # acelerar solo si no cabe
        src = fwd * sp                              # segundos del original que se usan
        # Empieza un poco antes de la pirueta para que se vea desde el inicio
        c["start"] = float(np.clip(t0 - 0.15, 0, max(0.0, c["duration"] - src - 0.05)))
        c["speed"], c["src_len"] = sp, src
        if sp > 1.05:
            c["move"] += f" ×{sp:.1f}"
        if rewind:
            c["rewind"] = k_rw
            c["move"] += " + rewind"
    n_rw = sum(1 for c in clips if c.get("rewind"))
    if n_rw:
        log.append(f"Rewind ({k_rw}×) en {n_rw} pirueta(s).")
    n_fast = sum(1 for c in clips if c.get("speed", 1) > 1.05)
    if n_fast:
        log.append(f"{n_fast} pirueta(s) aceleradas un poco para que se vean completas.")

    if endcard_file and use_endcard:
        # Cierre propio (imagen o video): reemplaza al cierre que trae la plantilla.
        name = os.path.basename(endcard_file)
        if os.path.splitext(endcard_file)[1].lower() in IMG_EXT:
            frames = int(round(float(endcard_dur) * FPS_OUT))
            clips.append(dict(path=endcard_file, name="(cierre)", start=0.0, frames=frames, score=1.0,
                              crop=None, grade=False, move="logo", image=True))
        else:
            cap, efps, etotal = _open(endcard_file)
            cap.release()
            secs = etotal / efps if etotal > 1 else float(endcard_dur)   # sin nº de fotogramas: usa la duración elegida
            frames = int(round(min(secs, ENDCARD_MAX_S) * FPS_OUT))
            clips.append(dict(path=endcard_file, name="(cierre)", start=0.0, frames=frames, score=1.0,
                              crop=None, grade=False, move="logo"))
        fade = True    # la música se apaga suave al terminar el cierre
        log.append(f"Cierre propio al final: {name} ({frames / FPS_OUT:.1f} s).")
    elif tpl is not None and tpl.endcard and use_endcard:
        a, b = tpl.endcard
        fa, fb = round(a / tpl.fps * FPS_OUT), round(b / tpl.fps * FPS_OUT)
        clips.append(dict(path=tpl.path, name="(cierre con logo)", start=a / tpl.fps,
                          frames=fb - fa, score=1.0, crop=None, grade=False, move="logo"))

    grade = None
    if match_color and tpl is not None:
        mus = np.mean([v.lab[0] for v in infos], 0)
        sds = np.mean([v.lab[1] for v in infos], 0)
        grade = ((mus, sds), tpl.lab)
        log.append("Colores igualados a los de la plantilla.")

    if darken > 0:
        log.append(f"Fondo oscurecido {darken * 100:.0f}% (la deportista no se toca).")
    total = render(clips, audio, audio_t0, out_path, out_size, fade, grade, darken, progress)
    progress(1.0, desc="Listo")
    log.append(f"Video final: {total:.2f}s → {out_path}")

    rows = []
    for k, c in enumerate(clips):
        m, s = divmod(c["start"], 60)
        rows.append([k + 1, c["name"], f"{int(m)}:{s:05.2f}",
                     round(c["frames"] / FPS_OUT, 2), c["move"], round(c["score"] * 100)])
    return rows, "\n".join(log)
