"""Puente entre Change BG (Nuxt) y el motor del editor de porrismo.

Uso: python cli.py <trabajo.json>

El JSON trae las rutas y los ajustes de make_edit (ver editor.py):
  {"videos": [...], "out": "...", "template": "...", "endcard": null, "music": null, "refs": [],
   "description": "", "options": {...}, "result": "resultado.json"}

Mientras trabaja escribe en stdout líneas "@@PORRISMO {json}" con el progreso;
al terminar guarda filas y log (o el error) en el archivo "result".
"""
import json
import os
import sys
import traceback

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

MARK = "@@PORRISMO "

# Ajustes que se pasan tal cual a make_edit (el resto se ignora).
ALLOWED = {
    "beats_per_cut": int, "copy_pacing": bool, "vary": bool, "max_dur": float,
    "music_start": float, "w_ref": float, "w_mov": float, "w_sharp": float,
    "order": str, "use_endcard": bool, "w_shot": float, "match_color": bool,
    "w_trick": float, "rewind": bool, "rewind_speed": int, "darken": float,
    "endcard_dur": float,
}


def emit(**data):
    sys.stdout.write(MARK + json.dumps(data, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def progress(frac=None, desc=None, **_):
    emit(progress=float(frac or 0), desc=desc or "")


def main(spec_path):
    with open(spec_path, encoding="utf-8") as f:
        spec = json.load(f)
    result_path = spec["result"]
    try:
        emit(progress=0, desc="Cargando el motor de IA")
        from editor import make_edit

        opts = {k: ALLOWED[k](v) for k, v in (spec.get("options") or {}).items()
                if k in ALLOWED and v is not None}
        if opts.get("order") == "plantilla" and not spec.get("template"):
            opts["order"] = "cronologico"
        rows, log = make_edit(spec["videos"], spec.get("music"), spec["out"],
                              refs=spec.get("refs") or [], description=spec.get("description") or "",
                              template=spec.get("template"), endcard_file=spec.get("endcard"),
                              progress=progress, **opts)
        out = {"ok": True, "rows": [[_plain(x) for x in r] for r in rows], "log": log}
    except Exception as e:  # noqa: BLE001 — cualquier error se devuelve a la app
        traceback.print_exc()
        out = {"ok": False, "error": str(e) or e.__class__.__name__}
    with open(result_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    return 0 if out["ok"] else 1


def _plain(x):
    """Convierte números de numpy a tipos JSON."""
    if hasattr(x, "item"):
        return x.item()
    return x


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Uso: python cli.py <trabajo.json>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
