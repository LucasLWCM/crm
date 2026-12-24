"""Lista de espera: ver, incluir e remover.
Chamadas lidas do código público do painel da Fresha em 21/12/2026."""

from __future__ import annotations

from typing import Optional

from ._leitura import _graphql
from .config import LOCATION_ID

STATUSES = ("REQUESTED", "BOOKED", "EXPIRED")

_LIST_QUERY = """
query waitlistList($locationId: ID!, $first: Int = 10, $after: String, $fromDate: Date, $toDate: Date, $status: Waitlists_WaitlistEntryStatus!) {
  entries: Waitlists_waitlistEntries(locationId: $locationId, first: $first, after: $after, fromDate: $fromDate, toDate: $toDate, statuses: [$status]) {
    pageInfo { hasNextPage endCursor }
    totalCount
    edges {
      node {
        id
        status
        createdAt
        note
        notified
        appointmentId
        customerId
        customer { id fullName contactNumber }
        availableTimeSlots { date time }
        preferredTimes { id fromDate toDate fromTime toTime }
        attendees {
          requestedOfferItems {
            offerItem {
              __typename
              ... on Waitlists_ServicePricingLevel {
                id
                requestedEmployee { employeeId employee { id fullName } }
                catalogItem { servicePricingLevel { id service { name } } }
              }
              ... on Waitlists_Package {
                id
                requestedEmployees { employeeId employee { id fullName } }
                catalogItem { packageVersion { id name } }
              }
            }
          }
        }
      }
    }
  }
}
"""

_CREATE_MUTATION = """
mutation createWaitlistEntry($input: Waitlists_CreateWaitlistEntryInput!) {
  __typename
  createWaitlistEntry: Waitlists_createWaitlistEntry(input: $input) {
    __typename
    waitlistEntry { __typename id }
  }
}
"""

_DELETE_MUTATION = """
mutation deleteWaitlistEntry($input: Waitlists_DeleteWaitlistEntryInput!) {
  __typename
  deleteWaitlistEntry: Waitlists_deleteWaitlistEntry(input: $input) { __typename id }
}
"""


def _simplify(node: dict) -> dict:
    services = []
    for attendee in node.get("attendees") or []:
        for item in attendee.get("requestedOfferItems") or []:
            offer = item.get("offerItem") or {}
            catalog = offer.get("catalogItem") or []
            catalog = (catalog[0] if catalog else {}) if isinstance(catalog, list) else catalog
            is_package = offer.get("__typename") == "Waitlists_Package"
            if is_package:
                name = (catalog.get("packageVersion") or {}).get("name")
                employees = offer.get("requestedEmployees") or []
            else:
                name = ((catalog.get("servicePricingLevel") or {}).get("service") or {}).get("name")
                employees = [offer.get("requestedEmployee") or {}]
            services.append(
                {
                    "pricingLevelId": None if is_package else offer.get("id"),
                    "packageId": offer.get("id") if is_package else None,
                    "serviceName": (name or "").strip() or None,
                    # Lista vazia = a cliente aceita qualquer profissional
                    "employees": [
                        {"id": e["employeeId"], "name": (e.get("employee") or {}).get("fullName")}
                        for e in employees if e.get("employeeId")
                    ],
                }
            )
    customer = node.get("customer") or {}
    return {
        "waitlistId": node["id"],
        "status": node.get("status"),
        "createdAt": node.get("createdAt"),
        "customerId": node.get("customerId"),
        "customerName": customer.get("fullName"),
        "customerPhone": customer.get("contactNumber"),
        "services": services,
        "preferredTimes": [
            {k: t.get(k) for k in ("fromDate", "toDate", "fromTime", "toTime")}
            for t in node.get("preferredTimes") or []
        ],
        "availableTimeSlots": [
            {"date": s.get("date"), "time": s.get("time")} for s in node.get("availableTimeSlots") or []
        ],
        "note": node.get("note") or "",
        "notified": node.get("notified"),
        "appointmentId": node.get("appointmentId"),
    }


def list_waitlist(
    status: str = "REQUESTED",
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    employee_id: Optional[str] = None,
    location_id: str = LOCATION_ID,
) -> list[dict]:
    """Lista de espera. status: REQUESTED (esperando), BOOKED (agendada) ou EXPIRED (vencida).
    employee_id filtra quem pediu essa profissional; quem aceita qualquer uma fica de fora."""
    if status not in STATUSES:
        raise ValueError(f"status deve ser um de {STATUSES}")
    entries: list[dict] = []
    after = None
    while True:
        variables = {"locationId": location_id, "first": 50, "status": status}
        if after:
            variables["after"] = after
        if from_date:
            variables["fromDate"] = from_date
        if to_date:
            variables["toDate"] = to_date
        page = _graphql("waitlistList", _LIST_QUERY, variables)["entries"]
        entries += [_simplify(e["node"]) for e in page["edges"]]
        if not page["pageInfo"]["hasNextPage"] or not page["edges"]:
            break
        after = page["pageInfo"]["endCursor"]
    if employee_id:
        entries = [
            e for e in entries
            if any(p["id"] == str(employee_id) for s in e["services"] for p in s["employees"])
        ]
    return entries


def add_to_waitlist(
    customer_id: str,
    pricing_level_ids: list[str],
    employee_id: Optional[str],
    preferred_times: list[dict],
    note: str = "",
    location_id: str = LOCATION_ID,
) -> dict:
    """Inclui a cliente na lista de espera.

    employee_id: profissional pedida; None = qualquer profissional.
    preferred_times: [{"fromDate": "2026-12-26", "toDate": "2026-12-26",
                       "fromTime": "13:00:00", "toTime": "18:00:00"}]. Sem horas = qualquer horário.
    """
    if not pricing_level_ids or not preferred_times:
        raise ValueError("Informe ao menos um serviço e um período.")
    data = _graphql(
        "createWaitlistEntry",
        _CREATE_MUTATION,
        {
            "input": {
                "attendees": [
                    {
                        "isBooker": True,
                        "requestedOfferItems": [
                            {
                                "offerItemType": "SERVICE_PRICING_LEVEL",
                                "servicePricingLevel": {
                                    "id": str(level),
                                    "requestedEmployeeId": str(employee_id) if employee_id else None,
                                    "serviceAddOns": [],
                                },
                            }
                            for level in pricing_level_ids
                        ],
                    }
                ],
                "customerId": str(customer_id),
                "note": note,
                "locationId": location_id,
                "preferredTimes": preferred_times,
            }
        },
        mutation=True,
    )
    return {"waitlistId": data["createWaitlistEntry"]["waitlistEntry"]["id"]}


def remove_from_waitlist(waitlist_id: str) -> dict:
    """Remove a cliente da lista de espera."""
    data = _graphql("deleteWaitlistEntry", _DELETE_MUTATION, {"input": {"id": str(waitlist_id)}}, mutation=True)
    return {"waitlistId": data["deleteWaitlistEntry"]["id"], "removed": True}
