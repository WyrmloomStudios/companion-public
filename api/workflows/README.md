# Image workflows

ComfyUI graphs, exported from ComfyUI. Put the file you want the API to use
here and point `COMFY_WORKFLOW_PATH_SELFIE` at it:

```
COMFY_WORKFLOW_PATH_SELFIE=workflows/selfie.json
```

Relative paths resolve against the api directory. Leaving the variable unset
turns image generation off and the app starts normally — most machines
working on this have no GPU. Setting it to something broken is fatal at
startup, on purpose: a typo in a path should not be indistinguishable from
deciding not to run images.

## RunPod Serverless

The pod billed by the hour whether it drew anything or not, and mostly it
did not. A serverless endpoint bills per second of work and scales to zero.
The price is a cold start of a minute or more, which is affordable only
because photographs are made outside the user's turn (see
`PendingPhotoService`).

```
RUNPOD_ENDPOINT_ID=<the id on the endpoint's page>
RUNPOD_API_KEY=<an API key that can reach it>
RUNPOD_MAX_WORKERS=<the endpoint's max workers; 1 if unset>
```

When these are set they win over `COMFY_BASE_URL`, which is then ignored.
Setting one without the other refuses to start, because falling back to the
pod would turn the actual mistake into "connection refused" on every
photograph. `RUNPOD_MAX_WORKERS` sizes the app's own queue: set it lower than
the endpoint's cap and workers sit unused; set it higher and RunPod queues the
overflow first in, first out, which loses the rule that a photo someone is
waiting for goes ahead of one nobody asked for. The queue is per process, so
with two copies of the API running, give each its share of the cap.

### Setting it up, once

1. **A network volume** in the datacenter you will run the GPUs in. The
   worker mounts it at `/runpod-volume` and looks for models in two places
   (see `worker/extra_model_paths.yaml`): `models/` at the volume's root,
   and `runpod-slim/ComfyUI/models/`, which is where RunPod's slim ComfyUI
   pod template puts them -- and where this project's volume already has
   them. Either folder name works for the two that ComfyUI renamed:
   `unet` or `diffusion_models`, `clip` or `text_encoders`.

   The table uses the root layout and the old names:

   | Folder                  | What goes in it                                                          | Read by       |
   | ----------------------- | ------------------------------------------------------------------------ | ------------- |
   | `models/unet/`          | the checkpoint in `models.json`, `realism_checkpoint.safetensors`                   | `UNETLoader`  |
   | `models/clip/`          | `qwen3vl_4b_fp8_scaled.safetensors`                                      | `CLIPLoader`  |
   | `models/vae/`           | `wan_2.1_vae.safetensors`                                                | `VAELoader`   |
   | `models/loras/`         | every companion's adapter, plus what the Power Lora Loader names: `WeightSlider_Krea2_v2`, `lenovo_Krea2`, `skin_detail_slider_krea2_ZT-V1` for the realism graph and `RealisticSnapshotKrea2V2` (on at 1.5 in both graphs) | both loaders  |
   | `models/checkpoints/`   | `sam3.1_multiplex_fp16.safetensors`                                      | SkinDetailer  |
   | `models/upscale_models/`| `4x-ClearRealityV1.safetensors`; `4xNomosWebPhoto_RealPLKSR.pth` for the selfie graph's hi-res pass | SkinDetailer, `UpscaleModelLoader` |

   SkinDetailer downloads those two on first use if it cannot find them,
   but into the container, which a serverless worker loses at every cold
   start. On the volume it finds them and downloads nothing. SAM 3.1 comes
   from `Comfy-Org/sam3.1` on Hugging Face and is under Meta's SAM License;
   ClearReality is `Kim2091/ClearRealityV1`, Apache-2.0. The node's other
   texture option, ITF, is CC-BY-NC-SA, so non-commercial; the graph does
   not select it.

   Filenames must match `models.json` and the companion rows exactly. To
   fill it, attach the volume to a cheap pod, where it mounts at
   `/workspace` rather than `/runpod-volume`, so the files go in
   `/workspace/models/...`. If the old pod's volume holds a whole ComfyUI
   install, the models are under `ComfyUI/models/` and need moving up a
   level. A move within one volume is a rename and costs nothing.

2. **The worker image**, from `worker/Dockerfile`. It is the stock
   worker-comfyui with the three custom packs the graphs use added, and
   the build ends by starting ComfyUI and checking that every node class
   named by any graph in this directory actually loaded. If a graph gains
   a node from a new pack, run `npm run sim:node-packs` against a pod that
   has it to find out which.

   **Let RunPod build it from GitHub.** Creating the endpoint, choose the
   GitHub source rather than a container image, connect the repository, and
   set the Dockerfile path to `api/workflows/worker/Dockerfile`. RunPod
   builds from the repository root, which is what the Dockerfile expects.
   Nothing is uploaded from your machine. Its builder allows 30 minutes for
   `docker build`.

   It builds once when the endpoint is created, and after that **only when
   a GitHub release is created**. An ordinary push changes nothing, so API
   commits never rebuild the worker, and a change to the worker image is
   not live until there is a release. A bad build can be rolled back from
   the endpoint's page.

   Building by hand instead also works, from the repository root; the
   command is at the top of the Dockerfile. Then the endpoint takes the
   pushed image's name, and every change needs a new tag, because RunPod
   caches by tag.

3. **The endpoint**: the build from step 2, the volume from step 1, and:
   - **Queue**, not Load balancer. The app submits jobs and polls for them.
   - **Active workers 0.** That is what scales it to zero.
   - **Max workers** the same as `RUNPOD_MAX_WORKERS`.
   - **Idle timeout** of a minute or two, not the default five seconds. A
     conversation that asks for a second photo should find the worker
     still warm. Idle time is billed, so this is the knob that trades
     money for cold starts.
   - **FlashBoot** on.
   - A GPU the pod's runs already fit in. The checkpoint is bf16 and the
     graph runs a detailer on top.

4. **Set the three variables and restart.** The boot log names the endpoint
   and its worker counts, or says the id or key was refused.

### What changes

- **Nothing is checked at boot.** On a pod, the app asked ComfyUI for every
  model and adapter at startup. Here there is nothing to ask until a job
  wakes a worker, so a missing file fails the job that uses it, with
  ComfyUI's validation error ("value not in list") naming the file in the
  log. The app retries and eventually tells the companion it did not work.
  (worker-comfyui 5.11 adds a clearer pre-flight for this, but has no image
  on Docker Hub yet, so the worker is on 5.10.)
- **Giving up cancels.** A generation abandoned on a pod finished on a GPU
  that was being paid for anyway. Here it would bill a worker for a picture
  nobody collects, so a timeout cancels the job, and so does a deploy:
  shutting down cancels every job in flight before the process exits. Every
  job also carries a ttl, so one a crashed process stopped watching is
  dropped by RunPod rather than run.
- **A bad moment on RunPod's API does not cost the picture.** A failed
  status poll is ridden out until the deadline. The result is kept for half
  an hour, so the next poll that gets through collects it.
- **Every job logs what it cost**: `Finished <id>: waited 34.2s, ran 18.1s`.
  Waiting is queue plus cold start; running is GPU time. Measure the cold
  start from these before tuning the idle timeout or
  `GENERATION_BUDGET_MS`, which is eight minutes to cover one -- RunPod's
  own wait for a worker included.
- **The endpoint is not public.** Every call needs the API key, which closes
  the hole the pod's proxy URL left open (below).

**Not yet seen running.** No image has been built and no job run, so the
first build and the first job are the test. The pod ran ComfyUI 0.30.0 and
the worker image has 0.34.0; newer, but not the same.

## On a RunPod pod

The fallback, used when no endpoint is configured.
`COMFY_BASE_URL` is the pod's proxy URL rather than localhost:

```
COMFY_BASE_URL=https://<pod-id>-8188.proxy.runpod.net
```

The client polls `/history` over plain HTTP rather than using ComfyUI's
websocket, which is the transport that survives the RunPod proxy — so
nothing extra is needed to make it work remotely.

Three things that do change:

- **Adapters live on the pod, not here.** `lora_name` names a file in the
  pod's own `models/loras`. Nothing in this app uploads them, so a LoRA in R2
  is not a LoRA ComfyUI can load. Put them on a RunPod **network volume**, or
  they vanish with the pod and every companion loses their face.
- **The proxy URL is public.** Anyone who knows the pod id can reach that
  ComfyUI: queue jobs on your GPU, read `/history`, and pull generated images
  from `/view`. Treat the URL as a
  credential and put something in front of the pod before it holds anything
  real.
- **Cold starts are slow.** A pod that has to load a Krea 2 checkpoint takes
  far longer on the first generation than on the tenth, and the wait belongs
  to whoever is calling — see the `signal` argument on `ComfyClient.run`.

## Export with "Save (API format)"

ComfyUI has two export formats and only one is usable. The menu item is
**Workflow → Export (API)**; the ordinary "Save" writes the editor's own
format, which has `nodes` as an array and is rejected with a message saying
so.

The usable shape is a flat map of node id to node:

```json
{
  "6": {
    "class_type": "CLIPTextEncode",
    "inputs": { "text": "", "clip": ["10", 1] },
    "_meta": { "title": "Positive Prompt" }
  }
}
```

## Which graph takes the picture

`COMFY_WORKFLOW_PATH_SELFIE` is the graph that has to be set. One more is
optional:

```
COMFY_WORKFLOW_PATH_SELFIE=workflows/selfie.json     # a picture of her, and the fallback
COMFY_WORKFLOW_PATH_REALISM=workflows/realism.json   # a picture of something
```

The subject picks the graph. A selfie — anything she is in, which the
composer frames as a phone held up — goes to the selfie graph; her desk,
her dog, the view from the window go to the realism graph, or to the
selfie graph when no realism graph is set. Both are drawn with the models
named in `models.json`.

`COMFY_WORKFLOW_PATH`, the universal graph's, is no longer read: the graph
was dropped (2026-10-16), the two tuned graphs doing everything it did. Set
without a selfie graph it is fatal at boot, so an install still pointing at
it finds out then rather than with pictures quietly off.

Nothing else changes: the slots, the titles and the overrides below are
identical for every graph.

`selfie.json` and `realism.json` were converted from the editor saves in
`comfyui/` by a script rather than exported from ComfyUI, with the seed
generator titled `Sampler` — the selfie graph also has a `KSampler` for its
hi-res refine, and two candidates for the seed slot would resolve to none.
Export a new version with "Save (API format)" and keep that title.

## The nodes it looks for

Nodes are addressed **by title, not by id**. Ids are assigned by the editor
and change whenever a graph is re-exported; a title is typed deliberately and
survives editing. Right-click a node → *Title* to set one.

**You usually do not have to.** The titles ComfyUI gives these nodes by
default are accepted too, so a graph exported straight out of the editor
generally works as it is. The slot names are the override for a graph
that wants to be unambiguous.

| Slot              | Also accepted (ComfyUI default)      | Classes it falls back to                                  | Missing means                                                   |
| ----------------- | ------------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------- |
| `Positive Prompt` | `CLIP Text Encode (Prompt)`          | `CLIPTextEncode`                                          | Fatal — nowhere to put the prompt                               |
| `CharacterLora`   | `Load Character Lora`                | `LoraLoader`, `LoraLoaderModelOnly`                       | Fatal — a trained face would be drawn as a stranger             |
| `Sampler`         | —                                    | `KSampler`, `KSamplerAdvanced`, `RandomNoise`, `SeedGenerator` | Warned — the seed is never set, so every picture is the same one |
| `Negative Prompt` | `CLIP Text Encode (Negative Prompt)` | `CLIPTextEncode`                                          | Fine — skipped silently                                         |
| `Checkpoint`      | `Load Diffusion Model`               | `UNETLoader`, `CheckpointLoaderSimple`                    | Fine — the graph keeps its own model                            |
| `CLIP`            | `Load CLIP`                          | `CLIPLoader`                                              | Fine — as above                                                 |
| `VAE`             | `Load VAE`                           | `VAELoader`                                               | Fine — as above                                                 |
| `Style`           | —                                    | —                                                         | Fine — nothing is appended to prompts                           |

Titles are matched ignoring case, because ComfyUI keeps whatever case was
typed and `LOAD CHARACTER LORA` against `Load Character Lora` means the same
thing. The slot's own name is tried first, so a graph that titles one node
by its slot name and leaves its neighbour on the default resolves to the one you
named.

**The seed is not always on the sampler.** On a graph where sampling is split
across several nodes — a FLUX lineage, or the `ClownsharKSampler` pair in the
current graph — the samplers read their seed from a link and there is nothing
to set on them. The number lives on a `RandomNoise` or `SeedGenerator` node,
and that is what the `Sampler` slot wants. Pointing it at a sampler whose
seed comes from a link means every picture comes out identical.

Everything else in the graph — scheduler, resolution, upscalers, detailers,
whatever else you have in there — belongs to whoever tunes it. Changing any
of it is a file swap and a restart rather than a deploy.

Two nodes sharing a title is treated as none, since picking one silently is
how a picture comes out wrong with nothing in the log. A missing title falls
back to a unique node of the right class, but never onto a node claimed by
another slot — otherwise a graph with no `Positive Prompt` would fall onto
the negative one and generate precisely the opposite picture.

## Spare LoRAs, and the group node

Adapters this app does not drive are left exactly as exported, including the
ones inside a **Power Lora Loader** group. That is the point of having them:
they run at whatever strength the graph was saved with.

It is also the thing to check before saving. Anything switched on in that
group runs on **every** picture the graph takes.

## The LoRA node

`lora_name` and `strength_model` are overwritten per generation from the
companion's record, so whatever they are set to in the exported graph does
not matter. `strength_clip` is overwritten too **where the node has one** —
`LoraLoaderModelOnly` passes CLIP through untouched and has no such input,
and writing one would invent an input the server is entitled to reject. The name must match a file ComfyUI can see in
its own `models/loras` directory — this app does not upload adapters into
ComfyUI.

**Whatever adapter you had selected when you exported is ignored, not
inherited.** A companion with no trained face renders with the node left in
place at zero strength, which passes the model and clip through untouched.
Zeroed rather than deleted, because removing a node breaks everything wired
downstream of it; and `lora_name` is left naming the exported file, because a
name pointing at nothing is rejected at validation before anything renders.

## Who holds the camera

A picture of her is a selfie unless the companion says `held_by: "someone
else"` in `send_photo`: a friend across the table, a colleague, a partner. Then the realism graph draws it, with her face
adapter kept, and the rewrite is told another person took it.
