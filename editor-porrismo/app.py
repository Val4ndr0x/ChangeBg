"""Interfaz del editor automático de porrismo. Ejecuta: python app.py"""
import datetime
import glob
import os
import shutil
import traceback

import gradio as gr

from editor import make_edit

BASE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(BASE, "salidas")
os.makedirs(OUT_DIR, exist_ok=True)
# Cierre propio (imagen o video con el logo): se guarda aquí y se reusa en cada video.
ENDCARD_DIR = os.path.join(BASE, "cierre")
os.makedirs(ENDCARD_DIR, exist_ok=True)


def saved_endcard():
    found = glob.glob(os.path.join(ENDCARD_DIR, "cierre.*"))
    return found[0] if found else None


def save_endcard(path):
    """Guarda el cierre subido (si es nuevo) y devuelve la ruta guardada."""
    if not path:
        return None
    if os.path.dirname(os.path.abspath(path)) == os.path.abspath(ENDCARD_DIR):
        return path
    clear_endcard()
    dest = os.path.join(ENDCARD_DIR, "cierre" + os.path.splitext(path)[1].lower())
    shutil.copyfile(path, dest)
    return dest


def clear_endcard():
    for f in glob.glob(os.path.join(ENDCARD_DIR, "cierre.*")):
        os.remove(f)

ORDERS = {
    "Imitar cada plano de la plantilla": "plantilla",
    "Orden de la rutina": "cronologico",
    "Mejores escenas en lo más fuerte de la canción": "energia",
}


def _paths(files):
    if not files:
        return []
    if not isinstance(files, list):
        files = [files]
    return [f if isinstance(f, str) else f.name for f in files]


def run(videos, template, music, refs, desc, own_end, end_dur, endcard, match_color, darken, rewind, rewind_speed, order, bpc, copy_pacing, vary, max_dur, start,
        w_trick, w_shot, w_ref, w_mov, w_sharp, progress=gr.Progress()):
    videos, template, music, refs = _paths(videos), _paths(template), _paths(music), _paths(refs)
    own_end = save_endcard(_paths(own_end)[0]) if own_end else None
    if not videos:
        raise gr.Error("Sube al menos un video con el material.")
    if not music and not template:
        raise gr.Error("Elige una plantilla o sube una canción.")
    order = ORDERS[order]
    if order == "plantilla" and not template:
        order = "cronologico"
    out = os.path.join(OUT_DIR, datetime.datetime.now().strftime("edit_%Y%m%d_%H%M%S.mp4"))
    try:
        rows, log = make_edit(videos, music[0] if music else None, out, refs=refs,
                              description=desc or "", beats_per_cut=int(bpc),
                              copy_pacing=copy_pacing, vary=vary, max_dur=float(max_dur),
                              music_start=float(start or 0), w_ref=w_ref, w_mov=w_mov,
                              w_sharp=w_sharp, order=order,
                              template=template[0] if template else None,
                              use_endcard=endcard or bool(own_end), endcard_file=own_end,
                              endcard_dur=float(end_dur), w_shot=w_shot, match_color=match_color,
                              w_trick=w_trick, rewind=rewind, rewind_speed=int(rewind_speed),
                              darken=float(darken) / 100,
                              progress=progress)
    except Exception as e:
        traceback.print_exc()
        raise gr.Error(str(e))
    return out, rows, log


with gr.Blocks(title="Editor de porrismo") as demo:
    gr.Markdown("# Editor automático de porrismo\n"
                "Sube el material y elige una plantilla (uno de tus edits). La app copia sus cortes, "
                "su música y su cierre, y llena cada plano con la mejor toma del material nuevo.")
    with gr.Row():
        with gr.Column():
            videos = gr.File(label="1. Material (video o videos sin editar de la deportista o la rutina)",
                             file_count="multiple", file_types=["video"])
            template = gr.File(label="2. Plantilla: un edit tuyo para copiar cortes, música y cierre con logo",
                               file_count="single", file_types=["video"])
            own_end = gr.File(label="3. Cierre: imagen o video con tu logo para el final de cada video "
                                    "(se guarda para la próxima vez; quítalo con la ×)",
                              file_count="single", file_types=["image", "video"], value=saved_endcard())
            end_dur = gr.Slider(1, 10, value=3, step=0.5, label="Duración del cierre si es imagen (s)")
            own_end.clear(clear_endcard)
            with gr.Accordion("Opcional: otra canción, referencias extra", open=False):
                music = gr.File(label="Canción (si no, usa la de la plantilla)", file_count="single",
                                file_types=["audio", "video"])
                refs = gr.File(label="Referencias extra (fotos o clips de lo que quieres que salga)",
                               file_count="multiple", file_types=["image", "video"])
                desc = gr.Textbox(label="Descripción (mejor en inglés, separa con comas)",
                                  placeholder="handstand, toe touch jump, smiling close-up with medal")
            with gr.Accordion("Ajustes", open=False):
                endcard = gr.Checkbox(True, label="Poner el cierre con logo de la plantilla (si no subiste uno propio)")
                match_color = gr.Checkbox(True, label="Igualar los colores a los de la plantilla")
                rewind = gr.Checkbox(True, label="Efecto rewind en las piruetas")
                rewind_speed = gr.Slider(2, 5, value=3, step=1, label="Velocidad del rewind (×)")
                order = gr.Radio(list(ORDERS), value="Imitar cada plano de la plantilla",
                                 label="Cómo elegir las tomas")
                w_trick = gr.Slider(0, 6, value=3.0, step=0.1,
                                    label="Peso: piruetas (saltos, patadas, ruedas, giros)")
                w_shot = gr.Slider(0, 5, value=1.0, step=0.1, label="Peso: parecido al plano de la plantilla")
                w_ref = gr.Slider(0, 3, value=1.0, step=0.1, label="Peso: parecido a las referencias extra")
                w_mov = gr.Slider(0, 3, value=1.0, step=0.1, label="Peso: movimiento")
                w_sharp = gr.Slider(0, 3, value=0.5, step=0.1, label="Peso: nitidez")
                gr.Markdown("**Sin plantilla** (cortes según los beats de la canción):")
                bpc = gr.Slider(1, 8, value=2, step=1, label="Beats por corte")
                copy_pacing = gr.Checkbox(True, label="Copiar el ritmo de corte de las referencias en video")
                vary = gr.Checkbox(True, label="Cortes más rápidos en las partes intensas")
                max_dur = gr.Slider(5, 300, value=60, step=5, label="Duración máxima (s)")
                start = gr.Number(0, label="Empezar la canción en el segundo")
            darken = gr.Slider(0, 90, value=35, step=5,
                               label="Oscuridad del fondo (%) — 0 = normal, 35 = suave, 75 = muy oscuro. "
                                     "La deportista no se oscurece.")
            btn = gr.Button("Crear video", variant="primary")
        with gr.Column():
            out_video = gr.Video(label="Resultado")
            log = gr.Textbox(label="Detalles", lines=6)
            table = gr.Dataframe(headers=["#", "Video", "Inicio", "Duración (s)", "Movimiento", "Puntaje"],
                                 label="Tomas elegidas")
    btn.click(run, [videos, template, music, refs, desc, own_end, end_dur, endcard, match_color, darken, rewind, rewind_speed, order, bpc, copy_pacing, vary,
                    max_dur, start, w_trick, w_shot, w_ref, w_mov, w_sharp], [out_video, table, log])

if __name__ == "__main__":
    # 0.0.0.0 = también accesible desde el móvil conectado al mismo Wi-Fi
    demo.queue().launch(inbrowser=True, allowed_paths=[OUT_DIR, ENDCARD_DIR], server_name="0.0.0.0",
                        server_port=int(os.environ.get("PUERTO", 7860)))
