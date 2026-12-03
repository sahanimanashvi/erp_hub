# syntax=docker/dockerfile:1.7
# The whole backend (every service in one process, backend/server.py), its
# migrations, the analytics consumer and the operator tool. Build context: the
# repository root.
FROM python:3.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONUTF8=1 \
    PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONPATH=/app/libs/py-common

# Dependencies first, so a code change does not reinstall them.
COPY deploy/backend/requirements.txt deploy/backend/constraints.txt /tmp/deps/
RUN pip install -r /tmp/deps/requirements.txt -c /tmp/deps/constraints.txt \
 && rm -rf /tmp/deps

WORKDIR /app
COPY libs/py-common libs/py-common
COPY backend backend
COPY deploy/backend/migrate.sh deploy/backend/admin_tool.py deploy/backend/

# A fixed, unprivileged user; uploads go to /data/uploads (a volume).
RUN groupadd --gid 10001 skolar \
 && useradd --uid 10001 --gid skolar --no-create-home --shell /usr/sbin/nologin skolar \
 && mkdir -p /data/uploads && chown skolar:skolar /data/uploads \
 && chmod 0755 deploy/backend/migrate.sh \
 && python -m compileall -q backend libs/py-common >/dev/null
USER skolar

WORKDIR /app/backend
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"
CMD ["python", "-m", "uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header"]
