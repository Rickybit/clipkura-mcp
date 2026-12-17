"""
An OpenAI-compatible embeddings endpoint for ClipKura's AI search: Ruri v3 on a Jetson's GPU.

    POST /v1/embeddings   {"model": "...", "input": "text" | ["text", ...], "encoding_format": "float" | "base64"}
    GET  /health          no token needed; tells the model, the device and the vector length

Every other request needs `Authorization: Bearer <EMBED_API_TOKEN>`. Nothing is stored: texts are turned into vectors
and forgotten, and the log has counts and times only, never the texts. Prefixes such as "検索クエリ: " are the
client's job, so the server works for any sentence-transformers model.
"""

import base64
import ctypes
import gc
import hmac
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL = os.environ.get("EMBED_MODEL", "cl-nagoya/ruri-v3-310m")
TOKEN = os.environ.get("EMBED_API_TOKEN", "")
PORT = int(os.environ.get("EMBED_PORT", "8000"))
MAX_INPUTS = int(os.environ.get("EMBED_MAX_INPUTS", "64"))
MAX_CHARS = int(os.environ.get("EMBED_MAX_CHARS", "8000"))
MAX_TOKENS = int(os.environ.get("EMBED_MAX_TOKENS", "1024"))
BATCH = int(os.environ.get("EMBED_BATCH", "8"))
MAX_BODY = 4 * 1024 * 1024


def log(message: str) -> None:
    print(f"[embed] {message}", file=sys.stderr, flush=True)


if len(TOKEN) < 32:
    log("EMBED_API_TOKEN must be set to at least 32 characters (see .env.example)")
    sys.exit(1)

import numpy as np  # noqa: E402  (after the token check, so a missing token fails fast)
import torch  # noqa: E402
from sentence_transformers import SentenceTransformer  # noqa: E402

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
started = time.monotonic()
# On the GPU the model runs in 16 bits, half the memory of float32; bfloat16 is what ModernBERT, the base of Ruri v3,
# was trained in. On a Jetson the CPU and the GPU share one memory, so the model is first read on the CPU, the memory
# that reading took is handed back, and only then is the model moved to the GPU: otherwise both would need room at once.
DTYPE = torch.float32
if DEVICE == "cuda":
    DTYPE = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
# reference_compile off: ModernBERT would otherwise try torch.compile, which needs Triton (not in the Jetson image).
model = SentenceTransformer(
    MODEL, device="cpu", model_kwargs={"dtype": DTYPE}, config_kwargs={"reference_compile": False}
)
gc.collect()
try:
    ctypes.CDLL("libc.so.6").malloc_trim(0)
except OSError:
    pass  # not glibc: the memory is handed back later, by the allocator's own rules
model = model.to(DEVICE)
model.max_seq_length = MAX_TOKENS


def take_gpu_memory() -> None:
    """Embeds one batch of the largest size the server handles, so PyTorch takes the GPU memory a request needs now.

    PyTorch keeps memory it has used for later requests. On a Jetson that matters: once other programs and the page
    cache fill the shared memory, the GPU often cannot get more, even though Linux would count it as available.
    """
    model.encode(["準備" * MAX_TOKENS] * BATCH, batch_size=BATCH, normalize_embeddings=True)


for attempt in range(1, 6):
    try:
        take_gpu_memory()
        break
    except RuntimeError as err:
        log(f"no GPU memory for a full batch yet ({attempt}/5): {err}")
        time.sleep(10)
else:
    log("giving up: the GPU memory for a full batch never came free")
    sys.exit(1)

# sentence-transformers 5 renamed the method; the old name still works in older versions.
DIMENSIONS = (getattr(model, "get_embedding_dimension", None) or model.get_sentence_embedding_dimension)()
gpu_lock = threading.Lock()
held = f", {torch.cuda.memory_reserved() >> 20} MiB of GPU memory held" if DEVICE == "cuda" else ""
log(f"{MODEL} on {DEVICE} ({str(DTYPE).removeprefix('torch.')}), {DIMENSIONS} dimensions, up to {MAX_TOKENS} tokens{held}, ready in {time.monotonic() - started:.1f} s")


class BadRequest(Exception):
    pass


def read_inputs(body: dict) -> list:
    raw = body.get("input")
    texts = [raw] if isinstance(raw, str) else raw
    if not isinstance(texts, list) or not texts or not all(isinstance(t, str) for t in texts):
        raise BadRequest("input must be a string or a non-empty array of strings")
    if len(texts) > MAX_INPUTS:
        raise BadRequest(f"at most {MAX_INPUTS} inputs per request")
    if any(not t.strip() for t in texts):
        raise BadRequest("input must not contain empty strings")
    return [t[:MAX_CHARS] for t in texts]


def embed(texts: list) -> tuple:
    with gpu_lock:
        try:
            vectors = model.encode(texts, batch_size=BATCH, normalize_embeddings=True, convert_to_numpy=True)
        except RuntimeError as err:
            if DEVICE != "cuda" or BATCH == 1:
                raise
            # Usually the GPU ran out of memory: one text at a time needs the least.
            log(f"a batch did not fit ({type(err).__name__}); trying one text at a time")
            vectors = model.encode(texts, batch_size=1, normalize_embeddings=True, convert_to_numpy=True)
        tokens = sum(len(ids) for ids in model.tokenizer(texts, truncation=True, max_length=MAX_TOKENS)["input_ids"])
    return vectors.astype(np.float32), tokens


class Handler(BaseHTTPRequestHandler):
    server_version = "clipkura-embed"
    sys_version = ""

    def log_message(self, format, *args):  # noqa: A002  (the base class's name)
        pass  # the default log has the client address and path; one line per request is written below instead

    def send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_error_json(self, status: int, message: str, kind: str) -> None:
        self.send_json(status, {"error": {"message": message, "type": kind}})

    def authorized(self) -> bool:
        header = self.headers.get("Authorization", "")
        given = header[7:] if header.startswith("Bearer ") else ""
        return hmac.compare_digest(given.encode(), TOKEN.encode())

    def do_GET(self):
        if self.path == "/health":
            self.send_json(200, {"status": "ok", "model": MODEL, "device": DEVICE, "dimensions": DIMENSIONS, "max_tokens": MAX_TOKENS})
        else:
            self.send_error_json(404, "not found", "not_found")

    def do_POST(self):
        if self.path != "/v1/embeddings":
            self.send_error_json(404, "not found", "not_found")
            return
        if not self.authorized():
            self.send_error_json(401, "missing or wrong bearer token", "authentication_error")
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                raise BadRequest(f"the body must be JSON of at most {MAX_BODY} bytes")
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise BadRequest("the body must be a JSON object")
            fmt = body.get("encoding_format", "float")
            if fmt not in ("float", "base64"):
                raise BadRequest("encoding_format must be float or base64")
            texts = read_inputs(body)
        except (BadRequest, ValueError) as err:
            self.send_error_json(400, str(err), "invalid_request_error")
            return

        started = time.monotonic()
        try:
            vectors, tokens = embed(texts)
        except Exception as err:  # noqa: BLE001  (the client gets a 500 and the log has the reason)
            log(f"embedding failed: {type(err).__name__}: {err}")
            self.send_error_json(500, "embedding failed", "server_error")
            return
        data = [
            {
                "object": "embedding",
                "index": i,
                "embedding": base64.b64encode(v.astype("<f4").tobytes()).decode() if fmt == "base64" else v.tolist(),
            }
            for i, v in enumerate(vectors)
        ]
        self.send_json(200, {"object": "list", "model": MODEL, "data": data, "usage": {"prompt_tokens": tokens, "total_tokens": tokens}})
        log(f"{len(texts)} texts, {tokens} tokens, {(time.monotonic() - started) * 1000:.0f} ms")


class Server(ThreadingHTTPServer):
    daemon_threads = True


if __name__ == "__main__":
    log(f"listening on port {PORT}")
    Server(("0.0.0.0", PORT), Handler).serve_forever()
