"""Com quem cada cliente foi atendida por último, nos últimos 12 meses.

A Fresha não informa isso por cliente: é preciso ler a agenda inteira, o que leva uns 25 segundos.
Por isso a leitura roda em segundo plano, a cada 6 horas, e fica na memória. Só guarda códigos.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import date, timedelta
from typing import Iterable, Optional

from . import client as fresha

log = logging.getLogger(__name__)

JANELAS, DIAS_POR_JANELA = 12, 31  # a leitura da agenda aceita até 31 dias
A_CADA_SEGUNDOS, NOVA_TENTATIVA_SEGUNDOS = 6 * 3600, 600

_ultimos: dict[str, dict[str, str]] = {}  # cliente -> profissional -> início do último atendimento


def ler(profissionais: list[str], hoje: date) -> dict[str, dict[str, str]]:
    novo: dict[str, dict[str, str]] = {}
    for i in range(JANELAS):
        fim = hoje - timedelta(days=DIAS_POR_JANELA * i)
        inicio = fim - timedelta(days=DIAS_POR_JANELA - 1)
        for ev in fresha.list_appointments(
            inicio.isoformat(), fim.isoformat(), employee_ids=profissionais,
            include_email=False, include_phone=False, include_employee_names=False,
        ):
            # Falta não conta: ela não foi atendida.
            if ev.get("systemStatus") != "COMPLETED" or not ev.get("customerId"):
                continue
            dela, prof = novo.setdefault(str(ev["customerId"]), {}), str(ev.get("employeeId"))
            dela[prof] = max(dela.get(prof, ""), ev["start"][:16])
    return novo


def ultima_profissional(clientes: Iterable[str], entre: Iterable[str]) -> Optional[str]:
    """A última que atendeu qualquer um desses cadastros, só entre as que fazem o que ela quer agora."""
    podem = set(entre)
    vezes = [(quando, prof) for c in clientes for prof, quando in _ultimos.get(c, {}).items() if prof in podem]
    return max(vezes)[1] if vezes else None


def _manter(profissionais: list[str], agora) -> None:
    global _ultimos
    while True:
        try:
            _ultimos = ler(profissionais, agora().date())
            espera = A_CADA_SEGUNDOS
        except Exception as exc:  # fica o que já tinha; sem nada, a assistente oferece a vaga mais próxima
            log.warning("não li o histórico das clientes: %s", type(exc).__name__)
            espera = NOVA_TENTATIVA_SEGUNDOS
        time.sleep(espera)


def iniciar(profissionais: list[str], agora) -> None:
    threading.Thread(target=_manter, args=(profissionais, agora), daemon=True, name="historico").start()
