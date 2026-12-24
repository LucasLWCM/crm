"""
Configuração compartilhada: lê o arquivo .env e monta a sessão HTTP autenticada
com os cookies do painel da Fresha.

Variáveis (no .env ao lado deste arquivo ou no ambiente):
  FRESHA_PARTNERS_SESSION  cookie fresha_partners_session (obrigatório)
  FRESHA_FHSID             cookie fhsid (obrigatório)
  FRESHA_PROVIDER_ID       id da conta (padrão 1089379)
  FRESHA_LOCATION_ID       id da unidade (padrão 1148642)
  FRESHA_TIMEZONE          fuso da unidade (padrão America/Campo_Grande)
  API_KEY                  chave exigida pelo servidor HTTP (server.py)
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

import requests

ENV_FILE = Path(__file__).with_name(".env")


def _load_env_file(path: Path = ENV_FILE) -> None:
    """Carrega KEY=VALUE do .env sem sobrescrever variáveis já definidas."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key.strip(), value)


_load_env_file()

PROVIDER_ID = os.environ.get("FRESHA_PROVIDER_ID", "1089379")
LOCATION_ID = os.environ.get("FRESHA_LOCATION_ID", "1148642")
TIMEZONE = os.environ.get("FRESHA_TIMEZONE", "America/Campo_Grande")
CLIENT_VERSION = "2.8.13785"
CLIENT_PLATFORM = "web"

PARTNERS_API = "https://partners-api.fresha.com"
CUSTOMERS_API = "https://customers-api.fresha.com"
GATEWAY_API = "https://partners-api-gateway.fresha.com"

COMMON_PARAMS: dict[str, str] = {
    "__pid": PROVIDER_ID,
    "_client_version": CLIENT_VERSION,
    "_client_platform": CLIENT_PLATFORM,
}


class SessionExpired(RuntimeError):
    """A Fresha recusou os cookies: é preciso fazer login de novo e atualizar o .env."""


def _check_auth(resp: requests.Response, *args, **kwargs) -> None:
    if resp.status_code in (401, 403):
        raise SessionExpired(
            f"Fresha respondeu {resp.status_code} em {resp.url.split('?')[0]}. "
            "A sessão provavelmente expirou: faça login em partners.fresha.com "
            "e atualize FRESHA_PARTNERS_SESSION e FRESHA_FHSID no .env."
        )


_session: Optional[requests.Session] = None


def get_session() -> requests.Session:
    """Sessão compartilhada (criada na primeira chamada)."""
    global _session
    if _session is None:
        cookie = os.environ.get("FRESHA_PARTNERS_SESSION", "")
        fhsid = os.environ.get("FRESHA_FHSID", "")
        if not cookie or not fhsid:
            raise SessionExpired(
                "FRESHA_PARTNERS_SESSION e FRESHA_FHSID não estão definidos. "
                "Preencha o arquivo .env (veja .env.example)."
            )
        s = requests.Session()
        s.cookies.set("fresha_partners_session", cookie, domain=".fresha.com")
        s.cookies.set("fhsid", fhsid, domain=".fresha.com")
        s.headers.update(
            {
                "user-agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/157.0.0.0 Safari/537.36"
                ),
                "origin": "https://partners.fresha.com",
                "referer": "https://partners.fresha.com/",
                "sec-fetch-site": "same-site",
                "sec-fetch-mode": "cors",
                "sec-fetch-dest": "empty",
            }
        )
        s.hooks["response"].append(_check_auth)
        _session = s
    return _session


class _LazySession:
    """Permite usar SESSION.get(...) sem criar a sessão na importação."""

    def __getattr__(self, name):
        return getattr(get_session(), name)


SESSION = _LazySession()
