"""
Funções de alto nível para usar a API interna da Fresha.

Junta as duas capturas (_leitura.py e _gestao.py) e resolve sozinho os detalhes
que a Fresha exige (preço de tabela, duração, id da reserva).
"""

from __future__ import annotations

import os
import time
from typing import Optional

from . import _espera, _gestao, _leitura
from .config import COMMON_PARAMS, PARTNERS_API, SESSION, SessionExpired

# Reexporta as funções básicas
list_staff = _leitura.list_staff
list_services = _leitura.list_services
list_appointments = _leitura.list_appointments
search_clients = _leitura.search_clients
create_client = _leitura.create_client
get_appointment_raw = _gestao.get_appointment
get_status_labels = _gestao.get_appointment_status_labels
get_cancellation_reasons = _gestao.get_cancellation_reasons
list_waitlist = _espera.list_waitlist
add_to_waitlist = _espera.add_to_waitlist
remove_from_waitlist = _espera.remove_from_waitlist

_services_cache: dict = {"at": 0.0, "levels": {}}
_CACHE_SECONDS = 600


def check_session() -> bool:
    """True se os cookies ainda valem. Lança SessionExpired se não."""
    resp = SESSION.get(f"{PARTNERS_API}/session", params=COMMON_PARAMS)
    resp.raise_for_status()
    return True


# Serviços que existem na Fresha só para uso interno: o CRM e a IA não os veem nem agendam.
# "Corte Masculino" entra aqui porque o salão cobra o mesmo do "Corte de cabelo" e a Fresha guarda outro preço.
# Para mudar, defina FRESHA_SERVICOS_INTERNOS com partes do nome, separadas por vírgula.
def is_internal_service(name: str) -> bool:
    termos = os.environ.get("FRESHA_SERVICOS_INTERNOS", "modelo,diária,corte masculino").lower().split(",")
    return any(t.strip() and t.strip() in (name or "").lower() for t in termos)


def list_client_services() -> list[dict]:
    """Serviços que podem ser oferecidos às clientes."""
    return [s for s in list_services() if not is_internal_service(s["name"])]


class NivelDesconhecido(ValueError):
    """O código de serviço pedido não existe no catálogo."""


def pricing_level_info(pricing_level_id: str) -> dict:
    """Duração (segundos) e preço de um nível de preço de serviço."""
    now = time.time()
    if now - _services_cache["at"] > _CACHE_SECONDS or pricing_level_id not in _services_cache["levels"]:
        levels = {}
        for svc in list_services():
            for pl in svc["pricingLevels"]:
                levels[str(pl["id"])] = {
                    "serviceId": svc["id"],
                    "serviceName": svc["name"],
                    "durationSeconds": pl["durationSeconds"],
                    "price": pl["price"],
                    "employeeIds": [str(e) for e in svc.get("employeeIds") or []],
                }
        _services_cache.update(at=now, levels=levels)
    try:
        return _services_cache["levels"][str(pricing_level_id)]
    except KeyError:
        raise NivelDesconhecido(f"Nível de preço {pricing_level_id} não encontrado em list_services().")


def _split_time(hhmm: str) -> tuple[int, int]:
    h, m = hhmm.split(":")[:2]
    return int(h), int(m)


def _price_str(price) -> str:
    if price is None:
        return "0"
    f = float(price)
    return str(int(f)) if f.is_integer() else str(f)


def _novo_servico(pricing_level_id: str, employee_id: str, day: str, start: str, duration_seconds: Optional[int] = None) -> dict:
    """Duração e preço vêm do catálogo."""
    info = pricing_level_info(pricing_level_id)
    h, m = _split_time(start)
    return _leitura.booking_input(
        str(pricing_level_id), _price_str(info["price"]), duration_seconds or info["durationSeconds"], str(employee_id), day, h, m
    )


def book_appointment(
    customer_id: str,
    pricing_level_ids: list[str],
    employee_id: str,
    day: str,
    start: str,
    duration_seconds: Optional[int] = None,
) -> dict:
    """Cria UM agendamento, com todos os serviços na mesma comanda. day='2026-11-24', start='17:50'."""
    return _leitura.create_appointment(
        str(customer_id), [_novo_servico(pid, employee_id, day, start, duration_seconds) for pid in pricing_level_ids]
    )


def get_appointment(appointment_id: str) -> dict:
    """Detalhes resumidos de um agendamento."""
    appt = _gestao.get_appointment(str(appointment_id))["data"]["appointment"]
    bookings = []
    for b in appt.get("bookings") or []:
        emp = (b.get("employees") or [{}])[0]
        bookings.append(
            {
                "bookingId": b.get("id"),
                "serviceName": (b.get("service") or {}).get("name"),
                "pricingLevelId": b.get("servicePricingLevelId"),
                "start": b.get("startWallClock"),
                "employeeId": emp.get("id"),
                "employeeName": (emp.get("employee") or {}).get("fullName"),
                "durationSeconds": sum(
                    s.get("durationInSeconds") or 0 for s in b.get("bookingTimeSegments") or []
                ),
            }
        )
    return {
        "appointmentId": appt.get("id"),
        "createdAt": appt.get("createdAt"),
        "primaryBookingId": appt.get("primaryBookingId"),
        "status": appt.get("status"),
        "statusLabelId": (appt.get("statusLabel") or {}).get("id"),
        "start": appt.get("startWallClock"),
        "customerId": appt.get("customerId"),
        "customerFirstName": (appt.get("customer") or {}).get("firstName"),
        "bookings": bookings,
    }


def _alterar(appointment_id: str, day: Optional[str], start: Optional[str], novos: list[str], notify_customer: bool) -> dict:
    """Move todos os serviços do agendamento e acrescenta os `novos`. Sem dia e hora, fica onde está."""
    appt = _gestao.get_appointment(str(appointment_id))["data"]["appointment"]
    inicios = {b["startWallClock"][:16] for b in appt["bookings"]}
    if len(inicios) != 1:
        raise ValueError("Os serviços desse agendamento começam em horários diferentes.")
    atual = inicios.pop()
    day, start = day or atual[:10], start or atual[11:16]
    niveis = {str(b["servicePricingLevelId"]) for b in appt["bookings"]}
    h, m = _split_time(start)
    result = _gestao.update_appointment(
        appt,
        new_date=day,
        new_time_hours=h,
        new_time_minutes=m,
        catalog_prices={n: _price_str(pricing_level_info(n)["price"]) for n in niveis},
        novos=[_novo_servico(pid, appt["bookings"][0]["employees"][0]["id"], day, start) for pid in novos],
        notify_customer=notify_customer,
    )
    payload = result["data"]["AppointmentsManager_updateAppointmentByEmployee"]["result"]
    if not payload["__typename"].endswith("Success"):
        raise RuntimeError(f"Fresha não confirmou a alteração: {payload}")
    return {"appointmentId": str(appointment_id), "day": day, "start": start}


def reschedule(appointment_id: str, day: str, start: str, notify_customer: bool = False) -> dict:
    """Muda data/horário do agendamento, com todos os serviços dele."""
    return _alterar(appointment_id, day, start, [], notify_customer)


def add_services(appointment_id: str, pricing_level_ids: list[str]) -> dict:
    """Acrescenta serviços a um agendamento que já existe: mesma comanda, mesma hora, mesma profissional."""
    return _alterar(appointment_id, None, None, pricing_level_ids, False)


STATUS_ALIASES = {
    "confirmado": "confirmed",
    "nao_confirmado": "unconfirmed",
    "ausencia": "no_show",
    "concluido": "completed",
}


def set_status(appointment_id: str, status: str) -> dict:
    """status: confirmed, unconfirmed, no_show ou completed.
    Status personalizados (ids numéricos) são recusados pela Fresha nesta chamada."""
    status = STATUS_ALIASES.get(status, status)
    booking_id = get_appointment(appointment_id)["primaryBookingId"]
    result = _gestao.set_appointment_status(str(booking_id), status)
    return {
        "appointmentId": str(appointment_id),
        "bookingId": str(booking_id),
        "status": ((result.get("data") or {}).get("attributes") or {}).get("status", status),
    }


def cancel(appointment_id: str, reason_id: Optional[str] = None, notify_customer: bool = True) -> dict:
    """Cancela sem cobrança. reason_id vem de get_cancellation_reasons()."""
    result = _gestao.cancel_appointment(
        str(appointment_id),
        cancellation_reason_id=reason_id,
        send_notification=notify_customer,
    )
    return {"appointmentId": result["data"]["cancelAppointmentWithNoCharge"]["appointmentId"], "cancelled": True}


__all__ = [
    "SessionExpired", "check_session", "list_staff", "list_services", "list_client_services", "is_internal_service", "list_appointments",
    "search_clients", "create_client", "book_appointment", "get_appointment", "reschedule", "add_services",
    "set_status", "cancel", "get_status_labels", "get_cancellation_reasons", "pricing_level_info",
    "list_waitlist", "add_to_waitlist", "remove_from_waitlist",
]
