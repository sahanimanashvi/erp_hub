"""India's states, union territories and cities: the one list now lives in
skolar_common.india_places, so tenancy-service's Add School checks a place with
the same list the School Profile does. Re-exported here for the ERP's imports."""

from skolar_common.india_places import (  # noqa: F401
    CITY_STATE,
    GST_STATE_CODES,
    INDIAN_STATES,
    STATE_ALIASES,
    STATE_CITIES,
    STATE_OF_GST_CODE,
    canonical_state,
)
