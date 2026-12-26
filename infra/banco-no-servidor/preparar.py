#!/usr/bin/env python3
"""Gera /opt/banco/.env uma única vez. Não imprime nenhum valor."""
import base64, hashlib, hmac, json, os, re, secrets, sys, time

DESTINO = "/opt/banco/.env"
if os.path.exists(DESTINO):
    sys.exit("o .env do banco já existe: os segredos ficam como estão")

crm = {}
for linha in open("/opt/crm/.env", encoding="utf-8"):
    m = re.match(r"([A-Z_0-9]+)=(.*)", linha.strip())
    if m:
        crm[m[1]] = m[2].strip("'\"")


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def chave(papel, segredo):
    agora = int(time.time())
    corpo = {"role": papel, "iss": "supabase", "iat": agora, "exp": agora + 10 * 365 * 86400}
    base = ".".join(b64(json.dumps(p, separators=(",", ":")).encode()) for p in ({"alg": "HS256", "typ": "JWT"}, corpo))
    return base + "." + b64(hmac.new(segredo.encode(), base.encode(), hashlib.sha256).digest())


jwt = secrets.token_hex(32)
valores = {
    "POSTGRES_PASSWORD": secrets.token_hex(24),
    "JWT_SECRET": jwt,
    "ANON_KEY": chave("anon", jwt),
    "SERVICE_ROLE_KEY": chave("service_role", jwt),
    "SITE_URL": "https://" + crm["DOMAIN"],
    # A nuvem: origem da cópia hoje, destino do backup diário depois da troca.
    "NUVEM_DB_URL": crm.get("SUPABASE_DB_ADMIN_URL") or crm["SUPABASE_DB_URL"],
    "NUVEM_URL": crm["NEXT_PUBLIC_SUPABASE_URL"],
    "NUVEM_SERVICE_KEY": crm["SUPABASE_SERVICE_ROLE_KEY"],
}
if "supabase.com" not in valores["NUVEM_DB_URL"]:
    sys.exit("o CRM já não aponta para a nuvem: recuso")
fd = os.open(DESTINO, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w") as f:
    for k, v in valores.items():
        f.write(f"{k}='{v}'\n")
print("ok:", ", ".join(valores))
