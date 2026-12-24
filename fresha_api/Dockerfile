# API da agenda (Fresha). Sobe junto do CRM; só a rede interna a alcança.
# Os cookies NÃO entram na imagem: o compose os passa como variáveis.
FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py ./fresha_api/
# Cadastros salvos sem telefone (volume no compose).
RUN mkdir /dados && chown nobody /dados
ENV FRESHA_DADOS_DIR=/dados
USER nobody
CMD ["python", "-m", "fresha_api.server"]
