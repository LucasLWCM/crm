#!/usr/bin/env python3
"""Manda o backup cifrado para o Storage da nuvem, lê de volta, compara e só então apaga os antigos."""
import hashlib, json, os, sys, urllib.error, urllib.request

URL, CHAVE = os.environ["NUVEM_URL"] + "/storage/v1/", os.environ["NUVEM_SERVICE_KEY"]
NOME, MANTER = os.environ["NOME"], int(os.environ["MANTER"])
BALDE = "backup-do-servidor"


def pedir(metodo, caminho, dados=None, tipo="application/json"):
    req = urllib.request.Request(URL + caminho, data=dados, method=metodo,
                                 headers={"apikey": CHAVE, "Authorization": "Bearer " + CHAVE, "Content-Type": tipo})
    return urllib.request.urlopen(req, timeout=300).read()


try:
    pedir("GET", "bucket/" + BALDE)
except urllib.error.HTTPError as e:
    if e.code not in (400, 404):
        raise
    pedir("POST", "bucket", json.dumps({"id": BALDE, "name": BALDE, "public": False}).encode())

corpo = open("/opt/banco/backups/" + NOME, "rb").read()
pedir("POST", f"object/{BALDE}/{NOME}", corpo, "application/octet-stream")
volta = pedir("GET", f"object/authenticated/{BALDE}/{NOME}")
if hashlib.sha256(volta).digest() != hashlib.sha256(corpo).digest():
    sys.exit("o backup na nuvem saiu diferente do local")

itens = json.loads(pedir("POST", "object/list/" + BALDE, json.dumps(
    {"prefix": "", "limit": 1000, "sortBy": {"column": "name", "order": "desc"}}).encode()))
velhos = [i["name"] for i in itens if i["name"].startswith("crm-")][MANTER:]
if velhos:
    pedir("DELETE", "object/" + BALDE, json.dumps({"prefixes": velhos}).encode())
print(f"nuvem: gravado e conferido; {len(itens) - len(velhos)} cópias guardadas")
