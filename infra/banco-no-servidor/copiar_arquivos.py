#!/usr/bin/env python3
"""Baixa cada arquivo da nuvem e grava aqui, conferindo o tamanho. Para no primeiro que não bater."""
import json, os, sys, urllib.parse, urllib.request

nuvem, k_nuvem, k_aqui = os.environ["NUVEM_URL"], os.environ["NUVEM_SERVICE_KEY"], os.environ["SERVICE_ROLE_KEY"]


def pedir(base, chave, caminho, dados=None, extra=None):
    h = {"apikey": chave, "Authorization": "Bearer " + chave, **(extra or {})}
    req = urllib.request.Request(base + "/storage/v1/object/" + caminho, data=dados, headers=h)
    return urllib.request.urlopen(req, timeout=30).read()


n = total = 0
for linha in open(os.environ["OBJETOS"], encoding="utf-8"):
    if not linha.strip():
        continue
    o = json.loads(linha)
    caminho = urllib.parse.quote(o["b"] + "/" + o["n"])
    corpo = pedir(nuvem, k_nuvem, "authenticated/" + caminho)
    if o["z"] is not None and len(corpo) != o["z"]:
        sys.exit("tamanho diferente num arquivo de " + o["b"])
    pedir("http://127.0.0.1:8000", k_aqui, caminho, corpo,
          {"x-upsert": "true", "Content-Type": o["t"] or "application/octet-stream", "Cache-Control": o["c"] or "no-cache"})
    if pedir("http://127.0.0.1:8000", k_aqui, "authenticated/" + caminho) != corpo:
        sys.exit("arquivo gravado saiu diferente em " + o["b"])
    n += 1
    total += len(corpo)
print(f"  {n} arquivos, {total // 1024} KB, todos idênticos")
