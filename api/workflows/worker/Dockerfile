# The RunPod Serverless worker that draws this app's photographs.
#
# worker-comfyui runs ComfyUI inside the worker and takes the same
# API-format graph the pod did, so nothing about the graph changes. The base
# image has ComfyUI and no models: checkpoints, adapters and the rest live on
# the endpoint's network volume, mounted at /runpod-volume. See
# workflows/README.md for the layout.
#
# Custom nodes have to be in the image. A serverless worker has no
# ComfyUI-Manager to fetch them on demand, and a graph naming a class that is
# not installed fails every job. The graphs in workflows/ use six that
# ComfyUI does not ship:
#
#   ClownsharKSampler_Beta, VAEEncodeAdvanced, SeedGenerator   RES4LYF
#   Film Grain (realism.json)                                  RES4LYF
#   Power Lora Loader (rgthree)                                rgthree-comfy
#   SkinDetailer                                     comfyui-skin-detailer
#
# The first five confirmed against the pod with `npm run sim:node-packs`,
# which asks a running ComfyUI where every class in the graph was loaded
# from; Film Grain by reading RES4LYF's __init__.py at the commit pinned
# below, which registers it from images.py.
#
# SkinDetailer is in no index, and two public repositories carry the folder
# name the pod reported. v3devv's is the one: its inputs match the pod's
# exactly, while aiorbust-jy's lacks six of them -- including texture_cleanup
# and texture_softness, which the graph sets, so it would reject the graph.
#
# **Built from the repository root**, because RunPod's GitHub integration
# builds from there and lets you choose only the Dockerfile's path:
#
#   Dockerfile path:  api/workflows/worker/Dockerfile
#
# RunPod builds it once when the endpoint is created, and again only when a
# GitHub release is created -- an ordinary push changes nothing, so commits
# to the API never rebuild the worker. To build by hand instead, from the
# repository root (service/):
#
#   docker build --platform linux/amd64 -f api/workflows/worker/Dockerfile \
#     -t <you>/elsewhere-comfy:1 .
#   docker push <you>/elsewhere-comfy:1
#
# Use a new tag for every hand-built change. RunPod caches images by tag,
# and a worker that pulled `:1` keeps running the old `:1`.
#
# Dockerfile.dockerignore beside this keeps the context to the files copied
# below; otherwise a local build sends node_modules and all. A new graph in
# workflows/ is picked up by the check without changes here.
# 5.10.0, not 5.11.0: 5.11.0 is a GitHub release with no image on Docker
# Hub, and the first RunPod build failed pulling it. Check the tag exists
# there before moving it on. 5.11's only gain is a per-job pre-flight that
# names a missing model file; without it ComfyUI's own validation still
# fails the job, just less readably.
FROM runpod/worker-comfyui:5.10.0-base

# In the Comfy registry with a published version.
RUN comfy-node-install rgthree-comfy

# In the registry with no published version, so cloned at a pinned commit
# instead. Its requirements go into /opt/venv by name: that is the venv
# ComfyUI is launched from, and comfy-cli installs into a different one.
ARG RES4LYF_COMMIT=56e44755d866c87ff9cb4b6608c8e42155db6ecc
RUN git init /comfyui/custom_nodes/RES4LYF \
    && cd /comfyui/custom_nodes/RES4LYF \
    && git remote add origin https://github.com/ClownsharkBatwing/RES4LYF \
    && git fetch --depth 1 origin "${RES4LYF_COMMIT}" \
    && git checkout FETCH_HEAD \
    && uv pip install --python /opt/venv/bin/python -r requirements.txt

# Not in the registry at all. No Python dependencies of its own. Its models
# (SAM 3.1 and ClearReality) download on first use into the container, which
# on serverless means every cold start -- so they belong on the network
# volume, where it looks first. See workflows/README.md.
ARG SKIN_DETAILER_COMMIT=8f16560ad1d428046ac0bc0390c86e48fd518b8d
RUN git init /comfyui/custom_nodes/comfyui-skin-detailer \
    && cd /comfyui/custom_nodes/comfyui-skin-detailer \
    && git remote add origin https://github.com/v3devv/comfyui-skin-detailer \
    && git fetch --depth 1 origin "${SKIN_DETAILER_COMMIT}" \
    && git checkout FETCH_HEAD

# Where models are looked for on the network volume: the worker's own
# layout and the slim pod template's, under old and new folder names. See
# the file for why the base image's version found nothing on this volume.
COPY api/workflows/worker/extra_model_paths.yaml /comfyui/extra_model_paths.yaml

# Start ComfyUI on the CPU and check that every node class any graph in
# workflows/ names actually loaded. Not `--quick-test-for-ci`: ComfyUI
# catches a custom node that fails to import and starts anyway, so that
# passes on an image missing the sampler. models.json is copied along with
# the graphs and names no node classes, so the check skips it.
#
# CHECK_NODES=0 skips it, for a node that will only import with a GPU
# present. Check the worker's first job log by hand if you do.
ARG CHECK_NODES=1
COPY api/workflows/worker/check-nodes.py /tmp/check/check-nodes.py
COPY api/workflows/*.json /tmp/check/graphs/
RUN if [ "${CHECK_NODES}" = "1" ]; then \
      python /tmp/check/check-nodes.py /comfyui /tmp/check/graphs/*.json; \
    fi \
    && rm -rf /tmp/check
