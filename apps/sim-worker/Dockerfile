# PitchWorld sim-worker (Python 3.12). Build context = repo root:
#   docker build -f apps/sim-worker/Dockerfile -t pitchworld-sim-worker .
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv PATH=/opt/venv/bin:$PATH PORT=3005 DATA_DIR=/data/raw
RUN pip install --no-cache-dir "uv>=0.8,<0.14"
WORKDIR /app
# dependencies first (layer cache), then the package itself
COPY apps/sim-worker/pyproject.toml apps/sim-worker/uv.lock apps/sim-worker/.python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY apps/sim-worker/src ./src
RUN uv sync --frozen --no-dev
EXPOSE 3005
CMD ["simworker", "worker"]
