FROM python:3.14-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WN_DATA_DIR=/data/wn
WORKDIR /importer
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY import_oewn.py ./
ENTRYPOINT ["python", "import_oewn.py"]
