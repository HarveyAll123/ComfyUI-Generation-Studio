# Rendering and the queue

One local ComfyUI instance is enough for normal use. Choose up to eight outputs per request, up to 32 in the Studio queue. Prepared jobs retain their own settings. Additional prompts wait on a single GPU. Studio checks available memory before each dispatch, waits for other ComfyUI jobs, and pauses the queue on errors. The **Release idle models** action appears under memory pressure. It affects ComfyUI's cache for that instance.

## Optional second GPU

Use this advanced option only on one computer with two dedicated matching CUDA GPUs, an independently working ComfyUI installation for each, and plenty of RAM. Each instance must see exactly one distinct GPU with a readable device UUID. Keep the servers on loopback and restrict both builds to trusted local users.

1. Install the same Studio extension on both builds. Use the same ComfyUI and model versions, filenames, input folder and output folder. Give the builds separate temporary folders and user directories.
2. Assign a different physical GPU to each build using ComfyUI's `--cuda-device` argument. Use a separate port for each build. For example the main build could use `--cuda-device 0 --port 8000` and the second build `--cuda-device 1 --port 8188`.
3. Only in the second build's launch environment, set `GENERATION_STUDIO_WORKER=1`. Start that build. Leave it dedicated to Studio.
4. Only in the main build's launch environment, set `GENERATION_STUDIO_SECOND_PORT=8188`, matching the worker's actual port. Start it. Connect Studio to the main build on 8000. To turn parallel mode off, remove these environment variables and restart the builds when idle.

Studio starts at most one job on each server. It verifies the second process, input/output directories and GPU identities. It checks the worker queue again before forwarding a job. If the second worker is unavailable before submission, Studio keeps the job for the main queue. If submission status is unclear, check both queues before retrying. The worker uses a separate filename suffix to avoid collisions. A worker restart loses its active tracking information. Do not submit unrelated jobs to that worker.

## Default thresholds

The [scheduling code](../local_generation_studio/web/capacity.mjs) uses memory counters reported by ComfyUI. These values are estimates in GiB, with a small allowance for hardware reservations.

| Job pairing | Installed RAM | RAM free | VRAM on each GPU |
| --- | ---: | ---: | ---: |
| Two small images | 64 | 32 | 24 |
| One video or a larger image model | 128 | 72 | 32 |
| Two videos | 192 | 112 | 48 |

The primary must still have at least 4 GiB VRAM free. The worker must have at least 75% of the table's VRAM threshold free. Long or reference-heavy jobs and text-to-image canvases above 2K always run individually. If a worker finishes before the primary, the next eligible task may overlap. When the primary finishes first the queue waits for the secondary to finish.

These checks do not reserve memory, measure temperatures, or detect PSU and hardware faults. A single generation may still exceed memory. Parallel mode has been tested with simulated workers. Validate both builds separately on your hardware before enabling it.
