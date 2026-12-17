# ClipKura's embedding server: Ruri v3 on the GPU of a Jetson Orin (JetPack 6.2, L4T r36.4).
# The base image already has PyTorch built for the Jetson GPU; only the libraries for the model are added.
FROM dustynv/pytorch:2.7-r36.4.0@sha256:8c18f5a68d17dcff25201d075e026c29c195886a999aedb651398617f9d3436c

# The base image points pip at a third-party index for Jetson wheels. The two libraries added here come from the
# default index (PyPI) instead, so that setting is dropped for this step. The constraints keep the base image's
# PyTorch and NumPy, which were built for the Jetson: pip must not replace them.
COPY requirements.txt /app/requirements.txt
RUN unset PIP_INDEX_URL PIP_EXTRA_INDEX_URL \
 && python3 -c "import numpy, torch; print('torch==' + torch.__version__); print('numpy==' + numpy.__version__)" > /tmp/keep.txt \
 && pip3 install -c /tmp/keep.txt -r /app/requirements.txt \
 && rm /tmp/keep.txt \
 && python3 -c "import torch, transformers, sentence_transformers; print('torch', torch.__version__, 'transformers', transformers.__version__, 'sentence-transformers', sentence_transformers.__version__)"

# The server runs as uid 1000 (compose.yaml). PyTorch looks up the name of the user it runs as, so that user must
# exist in the image.
RUN useradd --uid 1000 --no-create-home --home-dir /tmp --shell /usr/sbin/nologin embed

COPY server.py /app/server.py
ENV PYTHONDONTWRITEBYTECODE=1 HOME=/tmp HF_HOME=/models TORCHINDUCTOR_CACHE_DIR=/tmp/torchinductor
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s --start-period=300s \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"
CMD ["python3", "/app/server.py"]
