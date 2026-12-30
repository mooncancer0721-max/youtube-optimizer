#!/usr/bin/env python3
"""
YouTube 优化助手 v2.4.1 - 本机离线 Whisper 语音识别服务（零 Flask 依赖，免 API Key）

监听 http://127.0.0.1:8091，兼容：
  - GET  /health                         健康检查
  - POST /v1/audio/transcriptions        OpenAI 风格音频切片识别（实时同传，无需 yt-dlp）
  - POST /v1/transcribe-url/start        异步整片识别任务（兼容 B站优化助手协议，需 yt-dlp）
  - GET  /v1/transcribe-url/status/<id>  查询异步任务进度与结果

仅依赖 Python 标准库 + faster-whisper（无需安装 flask）。
若本机已运行 D:\\.dsh\\bin\\asr-server.py（端口 8091），插件会直接复用它，无需重复启动。

启动：
  python tools/local-whisper-server.py
可选环境变量：
  WHISPER_MODEL=small        (tiny/base/small/medium/large-v3-turbo，默认 small)
  WHISPER_DEVICE=auto        (auto/cuda/cpu，默认 auto)
  WHISPER_COMPUTE=int8       (int8/int8_float16/float16/float32，默认 int8)
  WHISPER_PORT=8091
"""

import json
import os
import subprocess
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from faster_whisper import WhisperModel

MODEL_NAME = os.environ.get("WHISPER_MODEL", "small")
DEVICE = os.environ.get("WHISPER_DEVICE", "auto")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE", "int8")
PORT = int(os.environ.get("WHISPER_PORT", "8091"))

_model = None
_model_lock = threading.Lock()
_jobs = {}
_jobs_lock = threading.Lock()


def get_model():
    global _model
    with _model_lock:
        if _model is None:
            print(f"[local-whisper] Loading model={MODEL_NAME} device={DEVICE} compute={COMPUTE_TYPE} ...")
            _model = WhisperModel(MODEL_NAME, device=DEVICE, compute_type=COMPUTE_TYPE)
            print("[local-whisper] Model loaded.")
    return _model


def parse_multipart(body, content_type):
    if "boundary=" not in content_type:
        return None, {}
    boundary = content_type.split("boundary=", 1)[1].strip().strip('"').encode()
    parts = body.split(b"--" + boundary)
    file_bytes, fields = None, {}
    for part in parts:
        if b"\r\n\r\n" not in part:
            continue
        head, data = part.split(b"\r\n\r\n", 1)
        data = data.rstrip(b"\r\n-")
        name = None
        for line in head.decode("utf-8", "ignore").split("\r\n"):
            if 'name="' in line:
                name = line.split('name="', 1)[1].split('"', 1)[0]
        if not name:
            continue
        if name == "file":
            file_bytes = data
        else:
            fields[name] = data.decode("utf-8", "ignore")
    return file_bytes, fields


def transcribe_file(path, language=None, is_music=False):
    model = get_model()
    lang = None if (not language or language == "auto") else language
    segments, info = model.transcribe(
        path,
        language=lang,
        vad_filter=not is_music,
        beam_size=5,
    )
    out_segs = []
    full_text = []
    for seg in segments:
        txt = (seg.text or "").strip()
        if not txt:
            continue
        out_segs.append({
            "start": round(float(seg.start), 3),
            "end": round(float(seg.end), 3),
            "text": txt,
        })
        full_text.append(txt)
    return {
        "language": getattr(info, "language", lang or "auto"),
        "text": " ".join(full_text),
        "segments": out_segs,
    }


def _run_url_job(job_id, url, language, is_music):
    def set_job(**kw):
        with _jobs_lock:
            _jobs[job_id].update(kw)

    try:
        set_job(status="downloading", progress_text="正在下载音轨…")
        with tempfile.TemporaryDirectory(prefix="ytopt_asr_") as tmp:
            out_tpl = os.path.join(tmp, "audio.%(ext)s")
            cmd = [
                "yt-dlp",
                "-f", "bestaudio/best",
                "--no-playlist",
                "-o", out_tpl,
                url,
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
            if proc.returncode != 0:
                raise RuntimeError((proc.stderr or proc.stdout or "yt-dlp failed")[:200])
            files = [os.path.join(tmp, f) for f in os.listdir(tmp)]
            if not files:
                raise RuntimeError("未找到下载的音轨文件")

            set_job(status="transcribing", progress_text="本机 Whisper 转写中…")
            result = transcribe_file(files[0], language=language, is_music=is_music)
            set_job(
                status="done",
                progress_text=f"完成 {len(result['segments'])} 条",
                language=result["language"],
                text=result["text"],
                segments=result["segments"],
                cues=result["segments"],
            )
    except Exception as exc:
        set_job(status="error", error=str(exc)[:240], progress_text="识别失败")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.end_headers()

    def do_GET(self):
        if self.path in ("/", "/health", "/v1/health"):
            self._json(200, {
                "ok": True,
                "model": MODEL_NAME,
                "device": DEVICE,
                "compute_type": COMPUTE_TYPE,
                "loaded": _model is not None,
            })
            return
        if self.path.startswith("/v1/transcribe-url/status/"):
            job_id = self.path.split("/v1/transcribe-url/status/", 1)[1].split("?", 1)[0].strip()
            with _jobs_lock:
                job = _jobs.get(job_id)
                if not job:
                    self._json(404, {"ok": False, "error": "job not found"})
                    return
                self._json(200, dict(job))
            return
        self._json(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""

        if self.path.startswith("/v1/transcribe-url/start"):
            try:
                data = json.loads(body.decode("utf-8") or "{}")
            except Exception as exc:
                self._json(400, {"error": f"bad json: {exc}"})
                return
            url = str(data.get("url") or "").strip()
            if not url:
                self._json(400, {"error": "missing url"})
                return
            language = str(data.get("language") or "auto").strip()
            is_music = bool(data.get("is_music", False))
            job_id = uuid.uuid4().hex[:16]
            with _jobs_lock:
                _jobs[job_id] = {"job_id": job_id, "status": "queued", "progress_text": "排队中…"}
            threading.Thread(target=_run_url_job, args=(job_id, url, language, is_music), daemon=True).start()
            self._json(202, {"ok": True, "job_id": job_id, "status": "queued"})
            return

        if self.path.startswith("/v1/audio/transcriptions"):
            raw, fields = parse_multipart(body, self.headers.get("Content-Type", ""))
            if not raw:
                self._json(400, {"error": "no file"})
                return
            language = fields.get("language", "auto")
            is_music = str(fields.get("is_music", "")).lower() in ("1", "true", "yes")
            with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as tf:
                temp_path = tf.name
                tf.write(raw)
            try:
                self._json(200, transcribe_file(temp_path, language=language, is_music=is_music))
            except Exception as exc:
                self._json(500, {"error": str(exc)[:240]})
            finally:
                try:
                    os.remove(temp_path)
                except OSError:
                    pass
            return

        self._json(404, {"error": "not found"})


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[local-whisper] Listening on http://127.0.0.1:{PORT} (model={MODEL_NAME}, device={DEVICE}, compute={COMPUTE_TYPE})")
    srv.serve_forever()
