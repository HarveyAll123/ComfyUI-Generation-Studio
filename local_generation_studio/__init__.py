"""Local Studio uses built-in ComfyUI nodes and optional read-only diagnostics."""
import logging
try:
    from .device_info import register
    register()
except Exception as exc:
    logging.warning("Generation Studio will use standard ComfyUI discovery (%s)", exc)
try:
    from .creations import register as register_gallery
    register_gallery()
except Exception as exc:
    logging.warning("Generation Studio will use local history (%s)", exc)
try:
    from .workers import register as register_workers
    register_workers()
except Exception as exc:
    logging.warning("Generation Studio will use the primary queue only (%s)", exc)
from importlib import import_module

for feature in ("assistant_runtime", "timeline", "remote"):
    try:
        import_module("." + feature, __package__).register()
    except Exception as exc:
        logging.warning("Generation Studio %s unavailable (%s)", feature, exc)

WEB_DIRECTORY = "./web"
from .apple_engines import MAPPINGS as NODE_CLASS_MAPPINGS, NAMES as NODE_DISPLAY_NAME_MAPPINGS
__all__ = ["WEB_DIRECTORY","NODE_CLASS_MAPPINGS","NODE_DISPLAY_NAME_MAPPINGS"]
