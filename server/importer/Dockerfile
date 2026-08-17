FROM python:3.14-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WN_DATA_DIR=/data/wn
WORKDIR /importer
RUN apt-get update \
    && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system app \
    && useradd --system --gid app --home-dir /nonexistent --no-create-home app
COPY requirements.txt ./
RUN python -m pip install --no-cache-dir --upgrade pip setuptools \
    && python -m pip install --no-cache-dir -r requirements.txt
COPY --chown=app:app import_oewn.py ./
RUN mkdir -p /data/wn && chown -R app:app /data /importer
USER app
ENTRYPOINT ["python", "import_oewn.py"]
