"""Leitura e criação: profissionais, serviços, agenda, clientes e novo agendamento.
Gerado por engenharia reversa (reverse-api-engineer) e adaptado para usar config.py."""

from __future__ import annotations

import json
import random
import string
import urllib.parse
from datetime import date, timedelta
from typing import Optional

from .config import (
    COMMON_PARAMS, CUSTOMERS_API, GATEWAY_API, LOCATION_ID, PARTNERS_API,
    SESSION, TIMEZONE,
)


# ---------------------------------------------------------------------------
# GraphQL helper
# ---------------------------------------------------------------------------

def _graphql(
    op_name: str,
    query: str,
    variables: dict,
    *,
    mutation: bool = False,
) -> dict:
    """
    POST a GraphQL operation to the Fresha partners gateway.

    The gateway accepts ``application/x-www-form-urlencoded`` bodies with keys
    ``operationName``, ``query``, and ``variables``.
    """
    param_key = "_mutation" if mutation else "_query"
    params = {**COMMON_PARAMS, param_key: op_name}

    body = urllib.parse.urlencode(
        {
            "operationName": op_name,
            "query":         query,
            "variables":     json.dumps(variables, separators=(",", ":")),
        }
    )

    resp = SESSION.post(
        f"{GATEWAY_API}/graphql",
        params=params,
        data=body,
        headers={
            "content-type": "application/x-www-form-urlencoded",
            "accept":       "application/json",
        },
    )
    resp.raise_for_status()
    result = resp.json()

    if result.get("errors"):
        raise ValueError(f"GraphQL errors: {result['errors']}")

    return result.get("data", {})


def _rand_key(n: int = 21) -> str:
    """Random alphanumeric string – used for idempotency / orderItemRef keys."""
    chars = string.ascii_letters + string.digits + "-_"
    return "".join(random.choices(chars, k=n))


# ---------------------------------------------------------------------------
# 1. list_staff
# ---------------------------------------------------------------------------

def list_staff(location_id: str = LOCATION_ID) -> list[dict]:
    """
    Return all active staff members for *location_id*.

    Each dict has keys:
        id, firstName, lastName, fullName, email
    """
    resp = SESSION.get(
        f"{PARTNERS_API}/v2/employees",
        params={
            **COMMON_PARAMS,
            "location-id":  location_id,
            "with-deleted": "false",
            "includes":     "compensation-addons",
        },
        headers={"accept": "*/*"},
    )
    resp.raise_for_status()

    # Response is JSON:API format: {"data": [...], "included": [...], "jsonapi": {...}}
    out = []
    for item in resp.json().get("data", []):
        attrs = item.get("attributes") or {}
        first = attrs.get("first-name") or ""
        last  = attrs.get("last-name")  or ""
        name  = attrs.get("name") or f"{first} {last}".strip()
        # Only include active employees (state != "deleted")
        if attrs.get("deleted-at"):
            continue
        out.append(
            {
                "id":        str(item.get("id", "")),
                "firstName": first,
                "lastName":  last,
                "fullName":  name,
                "email":     attrs.get("email"),
            }
        )
    return out


# ---------------------------------------------------------------------------
# 2. list_services
# ---------------------------------------------------------------------------

_PRICING_CATALOG_QUERY = """
query pricingCatalogList(
  $locationId: ID!,
  $first: Int!,
  $after: String,
  $filters: Pricing_CatalogFiltersInput
) {
  __typename
  catalog: Pricing_catalog(
    locationId: $locationId
    itemType: SERVICE_AND_BUNDLE
    first: $first
    after: $after
    filters: $filters
  ) {
    __typename
    pageInfo { __typename hasNextPage endCursor }
    categories { __typename id name color }
    edges {
      __typename
      node {
        __typename
        ... on Pricing_CatalogService {
          __typename
          id
          categoryId
          name
          employeeIds
          servicePricingLevels {
            __typename
            id
            name
            minDurationInSeconds
            maxDurationInSeconds
            price {
              __typename
              listPrice
              salePrice
              priceType
            }
          }
        }
      }
    }
  }
}
"""


def list_services(location_id: str = LOCATION_ID) -> list[dict]:
    """
    Return all services / bundles offered at *location_id*.

    Each dict has keys:
        id, name, categoryId, categoryName, employeeIds, pricingLevels

    *pricingLevels* is a list of dicts:
        id, name, durationSeconds, price, priceType
    """
    variables: dict = {
        "after":      None,
        "first":      100,
        "locationId": location_id,
        "filters":    None,
    }

    all_services: list[dict] = []
    has_next = True

    while has_next:
        data     = _graphql("pricingCatalogList", _PRICING_CATALOG_QUERY, variables)
        catalog  = data.get("catalog", {})
        page     = catalog.get("pageInfo", {})
        cats     = {c["id"]: c["name"] for c in catalog.get("categories", [])}
        has_next = page.get("hasNextPage", False)
        variables["after"] = page.get("endCursor")

        for edge in catalog.get("edges", []):
            node = edge.get("node", {})
            if node.get("__typename") != "Pricing_CatalogService":
                continue
            levels = []
            for pl in node.get("servicePricingLevels", []):
                price_obj = pl.get("price") or {}
                levels.append(
                    {
                        "id":              pl.get("id"),
                        "name":            pl.get("name") or "",
                        "durationSeconds": pl.get("minDurationInSeconds"),
                        "price":           price_obj.get("salePrice"),
                        "priceType":       price_obj.get("priceType"),
                    }
                )
            cat_id = node.get("categoryId", "")
            all_services.append(
                {
                    "id":           node.get("id"),
                    "name":         node.get("name"),
                    "categoryId":   cat_id,
                    "categoryName": cats.get(cat_id, ""),
                    "employeeIds":  node.get("employeeIds", []),
                    "pricingLevels": levels,
                }
            )

    return all_services


# ---------------------------------------------------------------------------
# 3. list_appointments
# ---------------------------------------------------------------------------

_CALENDAR_EVENTS_QUERY = """
query calendar_dailyCalendarEvents(
  $dates: [PartnersCalendar_PlainDate!]!,
  $locationIds: [ID!]!,
  $bookableAssets: [PartnersCalendar_BookableAssetInput!]!,
  $filters: PartnersCalendar_CalendarEventFiltersInput,
  $options: PartnersCalendar_CalendarEventOptionsInput,
  $visibilityFilters: PartnersCalendar_CalendarEventVisibilityFiltersInput,
  $clientCapabilities: [PartnersCalendar_CalendarClientCapability!],
  $includeBookingServiceDetails: Boolean! = true,
  $includeBookingAddOnNames: Boolean! = true,
  $includeBookingCustomerEmail: Boolean! = false,
  $includeBookingCustomerPhone: Boolean! = false,
  $includeBookingServiceCategory: Boolean! = false,
  $includeBookingServicePrice: Boolean! = false,
  $includeBookingPreferredNote: Boolean! = false,
  $includeBookingEmployeeNames: Boolean! = false,
  $includeBookingResourceNames: Boolean! = false
) {
  __typename
  dailyCalendarEvents: PartnersCalendar_dailyCalendarEvents(
    dates: $dates
    locationIds: $locationIds
    bookableAssets: $bookableAssets
    filters: $filters
    options: $options
    visibilityFilters: $visibilityFilters
    clientCapabilities: $clientCapabilities
  ) {
    __typename
    date
    locationId
    bookableAsset {
      __typename
      ... on PartnersCalendar_BookableEmployee { __typename id }
      ... on PartnersCalendar_BookableResource { __typename id }
    }
    counts {
      __typename
      total
      calendarBookingEvents
      crossLocationUnavailabilityIndicators
      linkedResourceUnavailabilityIndicators
    }
    events {
      __typename
      start
      end
      details {
        __typename
        ... on PartnersCalendar_CalendarBookingEvent {
          __typename
          bookingId
          revision
          parentBookingId
          appointmentId
          appointmentGroupId
          appointmentBookingCount
          locationId
          systemStatus
          statusLabel { __typename id }
          isHiddenByVisibilityFilters
          isOnline
          isProtected
          isRecurring
          employeeGenderRequested
          hasNote
          hasMembershipApplied
          hasPackageFreeService
          saleStatus
          salesOrderId
          customerId
          customer {
            __typename
            id
            fullName
            email       @include(if: $includeBookingCustomerEmail)
            contactNumber @include(if: $includeBookingCustomerPhone)
          }
          groupOwnerCustomerId
          appointmentGroupOwner { __typename id fullName }
          serviceId
          service {
            __typename
            id
            name
            serviceGroup {
              __typename
              appointmentColor
              name @include(if: $includeBookingServiceCategory)
            }
          }
          servicePricingLevelId
          servicePricingLevel @include(if: $includeBookingServiceDetails) {
            __typename id name
          }
          bookingBundleItem {
            __typename
            bundleVersionId
            bundleVersion @include(if: $includeBookingServiceDetails) {
              __typename name
            }
          }
          bookingServiceAddOns {
            __typename
            quantity
            serviceAddOnId
            serviceAddOn @include(if: $includeBookingAddOnNames) {
              __typename name
            }
          }
          preferredNote @include(if: $includeBookingPreferredNote) {
            __typename
            note { __typename body }
          }
          pricing @include(if: $includeBookingServicePrice) {
            __typename
            status
            priceType
            servicePrice { __typename salePrice }
          }
          bookingTimeSegments {
            __typename
            durationType
            irreducibleDurationInSeconds
            isMainServicingTime
            isResourceBlocking
            sortingId
            totalDurationInSeconds
          }
          employees {
            __typename
            id
            isRequested
            employee @include(if: $includeBookingEmployeeNames) {
              __typename fullName
            }
          }
          resources {
            __typename
            id
            resource @include(if: $includeBookingResourceNames) {
              __typename name
            }
          }
        }
        ... on PartnersCalendar_CrossLocationUnavailabilityIndicatorV2 {
          __typename bookingId locationId
        }
        ... on PartnersCalendar_LinkedResourceUnavailabilityIndicatorV2 {
          __typename bookingId linkedResourceId
        }
        ... on PartnersCalendar_CalendarEmployeeBlockedTimeEvent {
          __typename
          blockedTimeId revision employeeId title note allowOnlineBooking
          blockedTimeTypeId
          blockedTimeType { __typename id name emoji }
          repeat { __typename type frequency interval count weekDays }
          scheduleEndDate
          group { __typename id employeeIds }
        }
        ... on PartnersCalendar_CalendarResourceBlockedTimeEvent {
          __typename
          blockedTimeId revision resourceId title note
          repeat { __typename type frequency interval count weekDays }
          scheduleEndDate
          group { __typename id resourceIds }
        }
      }
    }
  }
}
"""


def list_appointments(
    start: str,
    end: str,
    location_id: str = LOCATION_ID,
    employee_ids: Optional[list[str]] = None,
    include_email: bool = True,
    include_phone: bool = True,
    include_employee_names: bool = True,
    include_blocks: bool = False,
) -> list[dict]:
    """
    List booking events between *start* and *end* (both inclusive, YYYY-MM-DD).

    Args:
        start:              Start date, e.g. ``"2026-11-24"``.
        end:                End date, e.g. ``"2026-11-24"``.
        location_id:        Fresha location ID (default: 1148642).
        employee_ids:       If given, only fetch events for these employees.
                            Otherwise all staff at the location are queried.
        include_email:      Include customer e-mail in results.
        include_phone:      Include customer phone number in results.
        include_employee_names: Include employee full name in results.
        include_blocks:     Also return blocked times, as dicts with
                            type="BLOCK", start, end, title, employeeId.

    Returns:
        List of dicts, one per BOOKING event:
            bookingId, appointmentId, start, end, systemStatus,
            customerId, customerName, customerEmail, customerPhone,
            serviceId, serviceName, price (string, em reais),
            employeeId, employeeName   (of the first assigned employee)
    """
    if employee_ids is None:
        staff = list_staff(location_id)
        employee_ids = [s["id"] for s in staff]

    # Expand date range
    start_dt = date.fromisoformat(start)
    end_dt   = date.fromisoformat(end)
    dates: list[str] = []
    cur = start_dt
    while cur <= end_dt:
        dates.append(cur.isoformat())
        cur += timedelta(days=1)

    variables: dict = {
        "bookableAssets": [{"id": eid, "type": "EMPLOYEE"} for eid in employee_ids],
        "clientCapabilities": ["EVENTUALLY_CONSISTENT_READS"],
        "dates": dates,
        "filters": {
            "eventTypes": [
                "BOOKING",
                "CROSS_LOCATION_UNAVAILABILITY_INDICATOR",
                "LINKED_RESOURCE_UNAVAILABILITY_INDICATOR",
                "EMPLOYEE_BLOCKED_TIME",
                "RESOURCE_BLOCKED_TIME",
            ],
            "includeCancelled": False,
        },
        "includeBookingAddOnNames":    True,
        "includeBookingCustomerEmail": include_email,
        "includeBookingCustomerPhone": include_phone,
        "includeBookingEmployeeNames": include_employee_names,
        "includeBookingPreferredNote": False,
        "includeBookingResourceNames": False,
        "includeBookingServiceCategory": False,
        "includeBookingServiceDetails":  True,
        "includeBookingServicePrice":    True,
        "locationIds": [location_id],
    }

    data = _graphql(
        "calendar_dailyCalendarEvents",
        _CALENDAR_EVENTS_QUERY,
        variables,
    )

    appointments: list[dict] = []
    seen_booking_ids: set[str] = set()

    for day in data.get("dailyCalendarEvents", []):
        asset = day.get("bookableAsset") or {}
        asset_emp_id = asset.get("id")

        for event in day.get("events", []):
            det = event.get("details") or {}
            if det.get("__typename") != "PartnersCalendar_CalendarBookingEvent":
                # Tudo que não é atendimento indisponibiliza a profissional.
                if include_blocks:
                    kind = det.get("blockedTimeType") or {}
                    appointments.append(
                        {
                            "type":       "BLOCK",
                            "start":      event.get("start"),
                            "end":        event.get("end"),
                            "title":      det.get("title") or kind.get("name"),
                            "employeeId": asset_emp_id,
                        }
                    )
                continue

            booking_id = det.get("bookingId", "")
            if booking_id in seen_booking_ids:
                continue
            seen_booking_ids.add(booking_id)

            customer = det.get("customer") or {}
            service  = det.get("service")  or {}
            emps     = det.get("employees") or []
            first_emp = emps[0] if emps else {}
            emp_obj   = first_emp.get("employee") or {}

            appointments.append(
                {
                    "bookingId":     booking_id,
                    "appointmentId": det.get("appointmentId"),
                    "start":         event.get("start"),
                    "end":           event.get("end"),
                    "systemStatus":  det.get("systemStatus"),
                    "customerId":    det.get("customerId"),
                    "customerName":  customer.get("fullName"),
                    "customerEmail": customer.get("email"),
                    "customerPhone": customer.get("contactNumber"),
                    "serviceId":     det.get("serviceId"),
                    "serviceName":   service.get("name"),
                    "price":         ((det.get("pricing") or {}).get("servicePrice") or {}).get("salePrice"),
                    "employeeId":    first_emp.get("id") or asset_emp_id,
                    "employeeName":  emp_obj.get("fullName"),
                }
            )

    appointments.sort(key=lambda a: a.get("start") or "")
    return appointments


# ---------------------------------------------------------------------------
# 4. search_clients
# ---------------------------------------------------------------------------

def search_clients(query: str, limit: int = 25) -> list[dict]:
    """
    Search for clients by name, e-mail, or phone.

    Args:
        query:  Search string.
        limit:  Max results (default 25).

    Returns:
        List of dicts: id, name, firstName, lastName, email, contactNumber
    """
    resp = SESSION.get(
        f"{CUSTOMERS_API}/v2/customer-search",
        params={
            **COMMON_PARAMS,
            "limit":                   limit,
            "offset":                  0,
            "query":                   query,
            "include-customers-count": "false",
        },
        headers={"accept": "application/vnd.api+json"},
    )
    resp.raise_for_status()

    out = []
    for item in resp.json().get("data", []):
        attrs = item.get("attributes") or {}
        out.append(
            {
                "id":            item.get("id"),
                "name":          attrs.get("name"),
                "firstName":     attrs.get("first-name"),
                "lastName":      attrs.get("last-name"),
                "email":         attrs.get("email"),
                "contactNumber": attrs.get("contact-number"),
            }
        )
    return out


# ---------------------------------------------------------------------------
# 5. create_client
# ---------------------------------------------------------------------------

def create_client(
    first_name: str,
    last_name: str = "",
    email: str = "",
    phone: Optional[str] = None,
    birthday: Optional[tuple[int, int, Optional[int]]] = None,
) -> dict:
    """
    Create a new client record.

    Args:
        first_name:  First name (required).
        last_name:   Last name.
        email:       E-mail address.
        phone:       Phone number with country code, e.g. ``"+5567999001234"``.
        birthday:    (day, month, year); year may be None.

    Returns:
        Dict: id, name, firstName, lastName, email
    """
    day, month, year = birthday or (None, None, None)
    payload = {
        "data": {
            "type": "customer-create-requests",
            "attributes": {
                "first-name":                        first_name,
                "last-name":                         last_name,
                "gender":                            "",
                "pronoun":                           None,
                "email":                             email,
                "contact-number":                    phone,
                "additional-contact-number":         None,
                "additional-email":                  "",
                "birthday-day":                      day,
                "birthday-month":                    month,
                "birthday-year":                     year,
                "enable-email-notifications":        True,
                "enable-sms-notifications":          True,
                "enable-whatsapp-notifications":     True,
                "accepts-marketing-notifications":   True,
                "accepts-sms-marketing-notifications":    True,
                "accepts-whatsapp-marketing-notifications": True,
                "marketplace-appointment-confirmation-enabled": True,
                "is-changed":                        True,
                "occupation":                        None,
                "nationality":                       None,
                "avatar-filename":                   "",
                "referrer-reward-template-ids":      None,
                "referee-reward-template-id":        None,
                "tag-ids":                           [],
                "tag-names":                         [],
                "selected-language-locale-code":     "",
                "creation-source":                   "appointment",
            },
            "relationships": {
                "referral-source": {
                    "data": {
                        "attributes": {"id": "6779224"},
                        "type":       "referral-source",
                    }
                },
                "referred-by-customer": {"data": None},
                "addresses":            {"data": []},
                "emergency-contacts": {
                    "data": [
                        {
                            "type": "emergency-contact",
                            "attributes": {
                                "type":           "primary",
                                "full-name":      "",
                                "relationship":   "",
                                "contact-number": None,
                                "email":          "",
                                "destroy":        True,
                            },
                        },
                        {
                            "type": "emergency-contact",
                            "attributes": {
                                "type":           "secondary",
                                "full-name":      "",
                                "relationship":   "",
                                "contact-number": None,
                                "email":          "",
                                "destroy":        True,
                            },
                        },
                    ]
                },
            },
        }
    }

    resp = SESSION.post(
        f"{CUSTOMERS_API}/v2/customers",
        params=COMMON_PARAMS,
        json=payload,
        headers={
            "content-type": "application/vnd.api+json",
            "accept":       "application/vnd.api+json",
        },
    )
    resp.raise_for_status()

    item  = resp.json().get("data", {})
    attrs = item.get("attributes") or {}
    return {
        "id":        item.get("id"),
        "name":      attrs.get("name"),
        "firstName": attrs.get("first-name"),
        "lastName":  attrs.get("last-name"),
        "email":     attrs.get("email"),
    }


# ---------------------------------------------------------------------------
# 6. create_appointment
# ---------------------------------------------------------------------------

_CREATE_APPOINTMENT_MUTATION = """
mutation createAppointmentByEmployee($input: AppointmentsManager_CreateAppointmentByEmployeeInput!) {
  __typename
  AppointmentsManager_createAppointmentByEmployee(input: $input) {
    __typename
    appointment { __typename id }
    primaryBookingId
    warnings { __typename message }
  }
}
"""


def create_appointment(
    customer_id: str,
    service_pricing_level_id: str,
    employee_id: str,
    appt_date: str,
    hour: int,
    minute: int,
    duration_seconds: int,
    catalog_price: str,
    location_id: str = LOCATION_ID,
    timezone: str = TIMEZONE,
) -> dict:
    """
    Create a new appointment.

    Args:
        customer_id:              Fresha customer ID (from search_clients / create_client).
        service_pricing_level_id: Pricing level ID of the chosen service.
        employee_id:              Staff member ID.
        appt_date:                Appointment date, e.g. ``"2026-11-24"``.
        hour:                     Start hour (0-23).
        minute:                   Start minute (0-59).
        duration_seconds:         Service duration in seconds.
        catalog_price:            List price as string, e.g. ``"220"``.
        location_id:              Fresha location ID.
        timezone:                 IANA timezone string.

    Returns:
        Dict: appointmentId, bookingId, warnings (list of str)
    """
    variables: dict = {
        "input": {
            "appointment": {
                "bookings": [
                    {
                        "bookedServiceAddOns": [],
                        "employees": [{"id": employee_id, "requested": False}],
                        "orderItemRef": _rand_key(21),
                        "resources": [],
                        "servicePricingLevel": {
                            "catalogPrice": catalog_price,
                            "id":           service_pricing_level_id,
                        },
                        "startDateAndTime": {
                            "date":      appt_date,
                            "timeOfDay": {
                                "hours":   hour,
                                "minutes": minute,
                                "seconds": 0,
                            },
                            "timezone":      timezone,
                            "wallClockTime": f"{hour:02d}:{minute:02d}:00",
                        },
                        "timeSegments": [
                            {
                                "durationInSeconds": duration_seconds,
                                "isMainServicingTime": True,
                                "sortingId":           0,
                                "type":                "SERVICING",
                            }
                        ],
                    }
                ],
                "customerId": customer_id,
                "locationId": location_id,
                "priceModifiers": [],
            },
            "appointmentProtection": {
                "appointmentProtectionAction": "DEFAULT_SETTINGS"
            },
            "metadata": {
                "idempotencyKey": _rand_key(21),
                "source":         "new",
            },
        }
    }

    data = _graphql(
        "createAppointmentByEmployee",
        _CREATE_APPOINTMENT_MUTATION,
        variables,
        mutation=True,
    )

    payload  = data.get("AppointmentsManager_createAppointmentByEmployee") or {}
    appt     = payload.get("appointment") or {}
    warnings = [w.get("message") for w in (payload.get("warnings") or []) if w]

    return {
        "appointmentId": appt.get("id"),
        "bookingId":     payload.get("primaryBookingId"),
        "warnings":      warnings,
    }


