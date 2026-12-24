"""Gestão: ver, remarcar, mudar status e cancelar agendamentos.
Gerado por engenharia reversa (reverse-api-engineer) e adaptado para usar config.py."""

from __future__ import annotations

import json
import random
import string
from typing import Optional

import requests

from .config import (
    CLIENT_PLATFORM, CLIENT_VERSION, GATEWAY_API, PARTNERS_API, PROVIDER_ID,
    TIMEZONE, get_session,
)

GRAPHQL_URL = f"{GATEWAY_API}/graphql"
REST_API_URL = PARTNERS_API

# ---------------------------------------------------------------------------
# GraphQL query / mutation strings (copied verbatim from captured traffic)
# ---------------------------------------------------------------------------

VIEW_APPOINTMENT_QUERY = """query viewAppointment($id: ID!) {
  __typename
  appointment: Appointments_appointment(id: $id) {
    __typename
    id
    version
    createdAt
    primaryBookingId
    customer {
      __typename
      id
      firstName
    }
    customerId
    locationId
    isOnline
    purchaseOrderId
    salesOrderId
    safetyStatus
    status
    statusLabel {
      __typename
      id
      isCustom
    }
    startWallClock
    groupAppointment {
      __typename
      groupId
      ownerId
    }
    recurrenceSettings {
      __typename
      id
      intervalBase
      intervalMultiplier
      endCondition {
        __typename
        ... on Appointments_RecurrenceEndByDate {
          __typename
          endsAt
        }
        ... on Appointments_RecurrenceEndByOccurrences {
          __typename
          endsAt
          occurrences
        }
      }
    }
    bookings {
      __typename
      id
      serviceId
      service {
        __typename
        id
        name
        patchTestRequired
        employeeRequired
        serviceResourceRequirements {
          __typename
          id
        }
        isResourceRequiredForProcessingTime
        isResourceRequiredForBlockedTime
        serviceGroup {
          __typename
          appointmentColor
        }
        servicePricingLevels {
          __typename
          id
          name
        }
      }
      servicePricingLevelId
      purchaseOrderItemId
      startWallClock
      employees {
        __typename
        id
        isRequested
        genderRequested
        employee {
          __typename
          id
          fullName
        }
      }
      resources {
        __typename
        id
      }
      bookingTimeSegments {
        __typename
        id
        durationInSeconds
        durationType
        isMainServicingTime
        sortingId
        totalDurationInSeconds
      }
      bookingServiceAddOns {
        __typename
        id
        serviceAddOnId
        serviceAddOn {
          __typename
          name
        }
        durationInSeconds
        quantity
        purchaseOrderItemId
      }
      bookingBundleItem {
        __typename
        id
        bundleInstanceId
        bundleItemId
        bundleVersionId
        bundleVersion {
          __typename
          id
          name
          outdated
          retailPrice
          pricingType
          percentageDiscount
          package {
            __typename
            id
          }
        }
      }
    }
  }
}"""

UPDATE_APPOINTMENT_MUTATION = """mutation updateAppointmentByEmployee($input: AppointmentsManager_UpdateAppointmentByEmployeeInput!) {
  __typename
  AppointmentsManager_updateAppointmentByEmployee(input: $input) {
    __typename
    result {
      __typename
      ... on AppointmentsManager_UpdateAppointmentByEmployeeSuccess {
        __typename
        appointment {
          __typename
          id
        }
        primaryBookingId
      }
      ... on AppointmentsManager_UpdateAppointmentByEmployeeAdditionalUserInputRequired {
        __typename
        requiredInputs {
          __typename
          code
          field
          message
        }
      }
    }
  }
}"""

CANCEL_APPOINTMENT_MUTATION = """mutation cancelAppointmentWithNoCharge($input: AppointmentProtection_CancelAppointmentWithNoChargeInput!) {
  __typename
  cancelAppointmentWithNoCharge: AppointmentProtection_cancelAppointmentWithNoCharge(
    input: $input
  ) {
    __typename
    appointmentId
  }
}"""

APPOINTMENT_STATUS_LABELS_QUERY = """query appointmentStatusLabels {
  appointmentStatusLabels: Appointments_appointmentStatusLabels {
    id
    name
    color
    icon
    isCustom
    providerId
    sortingId
    systemStatus
  }
}"""


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _common_query_params(operation_type: str, operation_name: str) -> dict:
    """Return common URL query parameters used on every Fresha API call."""
    return {
        f"_{operation_type}": operation_name,
        "_client_platform": CLIENT_PLATFORM,
        "_client_version": CLIENT_VERSION,
        f"__pid": PROVIDER_ID,
    }


def _rest_query_params() -> dict:
    """Return common URL query parameters for the REST API."""
    return {
        "__pid": PROVIDER_ID,
        "_client_version": CLIENT_VERSION,
        "_client_platform": CLIENT_PLATFORM,
    }


def _nanoid(size: int = 21) -> str:
    """Generate a URL-safe random ID in nanoid style (matches what the browser generates)."""
    alphabet = string.ascii_letters + string.digits + "-_"
    return "".join(random.choices(alphabet, k=size))


def _graphql_request(
    operation_type: str,  # "query" or "mutation"
    operation_name: str,
    query: str,
    variables: dict,
    extensions: Optional[dict] = None,
) -> dict:
    """
    POST a GraphQL operation to the Fresha partners API gateway.

    The API uses application/x-www-form-urlencoded (not JSON), with
    operationName, query, variables, and extensions as form fields.
    """
    if extensions is None:
        extensions = {"flow": "view_appointment", "flowSource": "fallback"}

    params = _common_query_params(operation_type, operation_name)
    data = {
        "operationName": operation_name,
        "query": query,
        "variables": json.dumps(variables, separators=(",", ":")),
        "extensions": json.dumps(extensions, separators=(",", ":")),
    }

    resp = get_session().post(
        GRAPHQL_URL,
        params=params,
        data=data,
        headers={"content-type": "application/x-www-form-urlencoded", "accept": "application/json"},
    )
    resp.raise_for_status()
    body = resp.json()

    if "errors" in body:
        raise RuntimeError(f"GraphQL errors: {body['errors']}")

    return body


def _rest_request(method: str, path: str, **kwargs) -> requests.Response:
    """Make a REST request to partners-api.fresha.com with JSONAPI content type."""
    url = REST_API_URL + path
    headers = {
        "content-type": "application/vnd.api+json",
        "accept": "application/vnd.api+json",
    }
    resp = get_session().request(
        method,
        url,
        params=_rest_query_params(),
        headers=headers,
        **kwargs,
    )
    resp.raise_for_status()
    return resp


# ---------------------------------------------------------------------------
# Public API functions
# ---------------------------------------------------------------------------


def get_appointment(appointment_id: str) -> dict:
    """
    Fetch full details for an appointment.

    Args:
        appointment_id: The Fresha appointment ID (e.g. "1355514638").

    Returns:
        GraphQL response dict. Appointment data is at data["appointment"].

    Example:
        appt = get_appointment("1355514638")
        print(appt["data"]["appointment"]["status"])
        print(appt["data"]["appointment"]["bookings"][0]["id"])  # booking ID
    """
    return _graphql_request(
        operation_type="query",
        operation_name="viewAppointment",
        query=VIEW_APPOINTMENT_QUERY,
        variables={"id": appointment_id},
    )


def get_appointment_status_labels() -> list:
    """
    Fetch all appointment status labels for this provider.

    Returns:
        List of status label dicts with keys: id, name, color, icon,
        isCustom, providerId, sortingId, systemStatus.

    Known system statuses: unconfirmed, confirmed, completed,
                           cancelled, no_show.
    Custom statuses have isCustom=True and a numeric id.
    """
    result = _graphql_request(
        operation_type="query",
        operation_name="appointmentStatusLabels",
        query=APPOINTMENT_STATUS_LABELS_QUERY,
        variables={},
    )
    return result["data"]["appointmentStatusLabels"]


def get_cancellation_reasons() -> list:
    """
    Fetch all cancellation reasons for this provider.

    Returns:
        List of reason dicts with keys: id, type, attributes
        (name, description, locked, etc.).

    Example:
        reasons = get_cancellation_reasons()
        for r in reasons:
            print(r["id"], r["attributes"]["name"])
    """
    resp = _rest_request("GET", "/cancellation-reasons")
    return resp.json().get("data", [])


def set_appointment_status(booking_id: str, status: str) -> dict:
    """
    Set the status of an appointment booking.

    Args:
        booking_id:  The booking ID (NOT appointment ID). Obtain from
                     get_appointment()["data"]["appointment"]["primaryBookingId"]
                     or bookings[0]["id"].
        status:      One of: "confirmed", "unconfirmed", "no_show",
                     or a custom status label ID (string).
                     Note: "no_show" is rejected by the server for future appointments.

    Returns:
        JSONAPI booking resource dict (the updated booking).

    Supported status values (from appointmentStatusLabels):
        "unconfirmed"  – Aguardando confirmação
        "confirmed"    – Confirmado
        "completed"    – Concluído
        "no_show"      – Ausência
        Custom IDs:    "2173621" (Aguardando), "2173622" (Iniciado)
    """
    body = {
        "data": {
            "type": "booking-status-create-requests",
            "attributes": {"status": status},
            "relationships": {
                "booking": {"data": {"type": "bookings", "id": str(booking_id)}}
            },
        }
    }
    resp = _rest_request("POST", "/booking-statuses", json=body)
    return resp.json()


def cancel_appointment(
    appointment_id: str,
    cancellation_reason_id: Optional[str] = None,
    cancel_future_appointments: bool = False,
    send_notification: bool = True,
) -> dict:
    """
    Cancel an appointment with no charge.

    Args:
        appointment_id:              The Fresha appointment ID.
        cancellation_reason_id:      Optional reason ID from get_cancellation_reasons().
                                     Pass None to cancel without a stated reason.
        cancel_future_appointments:  If True, also cancel future recurring instances.
        send_notification:           Send cancellation notification to client.

    Returns:
        GraphQL response dict. On success:
        data["cancelAppointmentWithNoCharge"]["appointmentId"] == appointment_id

    Example:
        # Cancel with a specific reason
        reasons = get_cancellation_reasons()
        reason_id = reasons[0]["id"]
        result = cancel_appointment("1355514638", cancellation_reason_id=reason_id)
    """
    cancellation_options: dict = {
        "cancelFutureAppointments": cancel_future_appointments,
    }
    if cancellation_reason_id is not None:
        cancellation_options["cancellationReasonId"] = str(cancellation_reason_id)

    variables = {
        "input": {
            "appointmentId": str(appointment_id),
            "cancellationOptions": cancellation_options,
            "sendNotification": send_notification,
        }
    }

    return _graphql_request(
        operation_type="mutation",
        operation_name="cancelAppointmentWithNoCharge",
        query=CANCEL_APPOINTMENT_MUTATION,
        variables=variables,
    )


def reschedule_appointment(
    appointment_id: str,
    new_date: str,
    new_time_hours: int,
    new_time_minutes: int,
    catalog_price: str,
    timezone: str = TIMEZONE,
    notify_customer: bool = False,
    appointment_protection_action: str = "NO_CHANGES",
) -> dict:
    """
    Reschedule an existing appointment to a new date/time.

    This function automatically fetches the appointment's current data
    (booking ID, employee, service pricing level, etc.) then executes
    the two-step reschedule flow:
      1. First attempt — server checks if notification preference is needed.
      2. If AdditionalUserInputRequired is returned, repeat with
         shouldNotifyCustomer set.

    Args:
        appointment_id:                 Fresha appointment ID.
        new_date:                       New date as "YYYY-MM-DD".
        new_time_hours:                 New start hour (0–23).
        new_time_minutes:               New start minute (0–59).
        catalog_price:                  Service's catalog price as a string (e.g. "220").
                                        This should match the service's current price.
        timezone:                       IANA timezone string for the location
                                        (e.g. "America/Campo_Grande").
        notify_customer:                Whether to send reschedule notification.
        appointment_protection_action:  Appointment protection handling.
                                        Use "NO_CHANGES" unless dealing with deposits.

    Returns:
        GraphQL response dict. On success:
        data["AppointmentsManager_updateAppointmentByEmployee"]["result"]
        ["__typename"] == "AppointmentsManager_UpdateAppointmentByEmployeeSuccess"

    Raises:
        RuntimeError: If the reschedule fails or returns an unexpected response.

    Example:
        result = reschedule_appointment(
            appointment_id="1355514638",
            new_date="2026-11-24",
            new_time_hours=18,
            new_time_minutes=10,
            catalog_price="220",
            timezone="America/Campo_Grande",
            notify_customer=False,
        )
    """
    # Step 0: Fetch current appointment data
    appt_resp = get_appointment(appointment_id)
    appt = appt_resp["data"]["appointment"]

    booking = appt["bookings"][0]  # assumes single-service appointment

    booking_id = booking["id"]
    primary_booking_id = appt["primaryBookingId"]
    customer_id = appt["customerId"]
    client_purchase_order_id = str(appt["purchaseOrderId"])
    version = appt["version"]
    service_pricing_level_id = booking["servicePricingLevelId"]

    # Employees
    emp_list = [
        {"id": str(e["id"]), "requested": e["isRequested"]}
        for e in booking["employees"]
    ]
    gender_requested = (
        booking["employees"][0]["genderRequested"]
        if booking["employees"]
        else "NO_PREFERENCE"
    )
    if not gender_requested:
        gender_requested = "NO_PREFERENCE"

    # Resources
    resources = [{"id": str(r["id"])} for r in booking.get("resources", [])]

    # Time segments — keep only SERVICING type
    time_segments = []
    for seg in booking.get("bookingTimeSegments", []):
        duration_type = seg.get("durationType", "SERVICING")
        time_segments.append({
            "durationInSeconds": seg["durationInSeconds"],
            "isMainServicingTime": seg["isMainServicingTime"],
            "sortingId": seg["sortingId"],
            "type": duration_type if duration_type else "SERVICING",
        })
    if not time_segments:
        # Fallback: 90-minute service
        time_segments = [
            {"durationInSeconds": 5400, "isMainServicingTime": True, "sortingId": 0, "type": "SERVICING"}
        ]

    # Service add-ons
    booked_add_ons = []
    for ao in booking.get("bookingServiceAddOns", []):
        booked_add_ons.append({
            "serviceAddOnId": str(ao["serviceAddOnId"]),
            "durationInSeconds": ao["durationInSeconds"],
            "quantity": ao["quantity"],
        })

    # Build the reschedule input (without additionalUserInput for step 1)
    wall_clock = f"{new_time_hours:02d}:{new_time_minutes:02d}:00"
    idempotency_key = _nanoid(21)
    order_item_ref = _nanoid(21)

    def _build_input(additional_user_input: Optional[dict] = None) -> dict:
        inp: dict = {}
        if additional_user_input is not None:
            inp["additionalUserInput"] = additional_user_input
        inp["appointment"] = {
            "bookings": [
                {
                    "bookedServiceAddOns": booked_add_ons,
                    "bookingId": str(booking_id),
                    "employeeGenderRequested": gender_requested,
                    "employees": emp_list,
                    "orderItemRef": order_item_ref,
                    "resources": resources,
                    "servicePricingLevel": {
                        "catalogPrice": str(catalog_price),
                        "id": str(service_pricing_level_id),
                        "priceType": "FIXED",
                    },
                    "startDateAndTime": {
                        "date": new_date,
                        "timeOfDay": {
                            "hours": new_time_hours,
                            "minutes": new_time_minutes,
                            "seconds": 0,
                        },
                        "timezone": timezone,
                        "wallClockTime": wall_clock,
                    },
                    "timeSegments": time_segments,
                }
            ],
            "clientPurchaseOrderId": client_purchase_order_id,
            "customerId": str(customer_id),
            "previouslySelectedPriceModifiers": [],
            "priceModifiers": [],
            "version": version,
        }
        inp["appointmentId"] = str(appointment_id)
        inp["appointmentProtection"] = {
            "appointmentProtectionAction": appointment_protection_action
        }
        inp["metadata"] = {
            "idempotencyKey": idempotency_key,
            "primaryBookingId": str(primary_booking_id),
        }
        return inp

    # Step 1: First attempt (no additionalUserInput)
    result = _graphql_request(
        operation_type="mutation",
        operation_name="updateAppointmentByEmployee",
        query=UPDATE_APPOINTMENT_MUTATION,
        variables={"input": _build_input()},
    )

    payload = result["data"]["AppointmentsManager_updateAppointmentByEmployee"]["result"]
    type_name = payload.get("__typename", "")

    if type_name == "AppointmentsManager_UpdateAppointmentByEmployeeSuccess":
        return result  # Done in one step

    if type_name == "AppointmentsManager_UpdateAppointmentByEmployeeAdditionalUserInputRequired":
        # Server needs shouldNotifyCustomer — provide it in step 2
        step2_result = _graphql_request(
            operation_type="mutation",
            operation_name="updateAppointmentByEmployee",
            query=UPDATE_APPOINTMENT_MUTATION,
            variables={"input": _build_input({"shouldNotifyCustomer": notify_customer})},
        )
        return step2_result

    raise RuntimeError(f"Unexpected reschedule response type: {type_name}\nFull response: {result}")


