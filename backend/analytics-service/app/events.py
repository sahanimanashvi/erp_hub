"""Event contract for analytics-service — re-exported from the shared module so
there is ONE canonical definition every service agrees on. See
`skolar_common.events` for the envelope, the type catalogue and the publisher.
"""
from skolar_common.events import EventEnvelope, EventType, publish_event  # noqa: F401
