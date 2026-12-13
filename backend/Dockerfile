# Playwright's image already has Chromium and its system libraries (amd64 and arm64 / Apple Silicon).
# Keep the tag in step with playwright== in requirements.txt.
FROM mcr.microsoft.com/playwright/python:v1.66.0-noble
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CRAWL4AI_NO_CLOUD_NOTICE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --break-system-packages -r requirements.txt
# The meaning-based chunk view uses all-MiniLM-L6-v2 (ONNX, about 90 MB), fetched once here so checks
# work offline. If this download fails the build still finishes; the app then tries again on first use,
# and the other two chunk views work either way.
ENV FASTEMBED_CACHE_PATH=/models
RUN python3 -c "from fastembed import TextEmbedding; TextEmbedding('sentence-transformers/all-MiniLM-L6-v2', cache_dir='/models')" \
    || echo "Model download failed; it will be retried when the app first needs it."
COPY app ./app
EXPOSE 8004
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8004", "--proxy-headers"]
