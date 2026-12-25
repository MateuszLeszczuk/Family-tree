FROM python:3.13-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY start.py .
ENV DANE_DIR=/dane PYTHONUNBUFFERED=1
EXPOSE 8000
CMD ["python", "start.py"]
