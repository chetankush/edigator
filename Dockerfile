# Edigator, hosted: web editor + REST API + MCP (with OAuth) in one container. See DEPLOY.md.
# Build: docker build -t edigator .            (add --build-arg MODELS=0 for a quick image without speech/voice models)
FROM node:22-bookworm-slim

# FFmpeg (with drawtext for the Free watermark), Chromium for the HyperFrames renderer, Python for Whisper/Kokoro,
# fonts for titles and the watermark. No recommends, to keep the image smaller.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg chromium python3 python3-venv ca-certificates curl \
      fonts-dejavu-core fonts-liberation fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*

# Python environment for speech-to-text (faster-whisper) and the voice (kokoro-onnx)
ENV VIRTUAL_ENV=/opt/venv
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir faster-whisper kokoro-onnx numpy

# Models, baked into the image so the server never downloads at runtime (local_files_only).
# Kokoro files are checked against pinned sha256 sums.
ARG MODELS=1
ENV HF_HOME=/opt/models/hf EDIGATOR_KOKORO=/opt/models/kokoro EDIGATOR_WHISPER_MODEL=small.en
RUN mkdir -p /opt/models/kokoro && if [ "$MODELS" = 1 ]; then \
      /opt/venv/bin/python -c "from faster_whisper import download_model; download_model('small.en')" && \
      cd /opt/models/kokoro && \
      curl -fsSL --retry 3 -o kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx && \
      curl -fsSL --retry 3 -o voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin && \
      printf '%s  %s\n' 7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5 kokoro-v1.0.onnx bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d voices-v1.0.bin | sha256sum -c - ; \
    fi

WORKDIR /app
# dependencies first, so code changes don't reinstall them
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/mcp-api/package.json apps/mcp-api/
COPY packages/cartridges/package.json packages/cartridges/
COPY packages/hyperframes-bridge/package.json packages/hyperframes-bridge/
COPY packages/ingest/package.json packages/ingest/
COPY packages/schema/package.json packages/schema/
COPY packages/sound-engine/package.json packages/sound-engine/
RUN corepack enable && pnpm install --frozen-lockfile --prod --config.strict-dep-builds=false
COPY . .

ENV NODE_ENV=production \
    EDIGATOR_HOST=0.0.0.0 PORT=8080 \
    EDIGATOR_ACCOUNTS=1 \
    EDIGATOR_HOME=/data/projects \
    EDIGATOR_PYTHON=/opt/venv/bin/python \
    HYPERFRAMES_BROWSER_PATH=/opt/hf/chrome \
    HF_HUB_OFFLINE=1 \
    HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1
RUN mkdir -p /data/projects /opt/hf && chown -R node:node /data /opt/hf
USER node
# Renderer browser: Google's pinned chrome-headless-shell on x86-64 (what HyperFrames is tested with).
# Google publishes no Linux ARM build, so ARM hosts fall back to Debian's Chromium.
RUN if [ "$(dpkg --print-architecture)" = amd64 ]; then \
      HYPERFRAMES_BROWSER_PATH= HOME=/opt/hf packages/hyperframes-bridge/node_modules/.bin/hyperframes browser ensure >/dev/null && \
      ln -s "$(HYPERFRAMES_BROWSER_PATH= HOME=/opt/hf packages/hyperframes-bridge/node_modules/.bin/hyperframes browser path | tail -1)" /opt/hf/chrome; \
    else ln -s /usr/bin/chromium /opt/hf/chrome; fi
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s CMD curl -fsS http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "apps/mcp-api/src/server.ts"]
