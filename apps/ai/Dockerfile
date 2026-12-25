# CivicFix helper: repeat risk, photo comparison, hiding faces and number plates.
FROM python:3.13-slim
# LightGBM runs its loops with OpenMP.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY get_models.py .
RUN python get_models.py /app/models
COPY civicfix_ai ./civicfix_ai
RUN useradd --system --no-create-home civicfix
USER civicfix
# Fewer memory pools: the server is shared with the API and the database.
ENV PYTHONUNBUFFERED=1 MODELS_DIR=/app/models MALLOC_ARENA_MAX=2
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=20s --start-period=60s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=15)"]
CMD ["uvicorn", "civicfix_ai.server:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--timeout-graceful-shutdown", "20"]
