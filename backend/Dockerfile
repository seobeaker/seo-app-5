# Playwright's image already has Chromium and its system libraries (amd64 and arm64 / Apple Silicon).
# Keep the tag in step with playwright== in requirements.txt.
FROM mcr.microsoft.com/playwright/python:v1.66.0-noble
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CRAWL4AI_NO_CLOUD_NOTICE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --break-system-packages -r requirements.txt
COPY app ./app
EXPOSE 8004
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8004", "--proxy-headers"]
