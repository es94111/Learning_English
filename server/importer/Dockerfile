FROM debian:trixie-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WN_DATA_DIR=/data/wn \
    PATH=/opt/venv/bin:$PATH

WORKDIR /importer

RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system app \
    && useradd --system --gid app --home-dir /nonexistent --no-create-home app \
    && python3 -m venv /opt/venv

COPY requirements.txt ./
RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir -r requirements.txt \
    && python -m pip check

COPY --chown=app:app import_oewn.py ./
RUN mkdir -p /data/wn && chown -R app:app /data /importer /opt/venv

USER app
ENTRYPOINT ["python", "import_oewn.py"]
