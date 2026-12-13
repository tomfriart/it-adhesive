FROM python:3.13-slim

ARG GIT_SHA=dev
ARG APP_VERSION=1.1.0
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="IT-Adhesive" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.created="${BUILD_DATE}"
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    GIT_SHA=${GIT_SHA} \
    APP_VERSION=${APP_VERSION} \
    BUILD_DATE=${BUILD_DATE}

WORKDIR /app

# WeasyPrint needs Pango/Cairo for text layout, a mime DB for image sniffing,
# and fonts — DejaVu/Liberation for Latin, Noto CJK for East-Asian documents.
# procps provides pgrep for the worker healthcheck.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libpq5 curl procps \
    libpango-1.0-0 libpangocairo-1.0-0 libgdk-pixbuf-2.0-0 \
    shared-mime-info fontconfig \
    fonts-dejavu-core fonts-liberation fonts-noto-cjk \
    fonts-inter fonts-jetbrains-mono \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

RUN groupadd --system app && useradd --system --gid app --create-home app
COPY --chown=app:app . .
RUN mkdir -p /app/staticfiles \
    && chown -R app:app /app/staticfiles \
    && chmod +x /app/entrypoint.sh

ENV PYTHONPATH=/app
USER app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8000/api/healthz || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["gunicorn", "config.wsgi:application", \
     "--bind", "0.0.0.0:8000", \
     "--workers", "3", \
     "--max-requests", "1000", \
     "--max-requests-jitter", "100", \
     "--timeout", "60", \
     "--graceful-timeout", "30", \
     "--keep-alive", "5", \
     "--access-logfile", "-", \
     "--error-logfile", "-"]
