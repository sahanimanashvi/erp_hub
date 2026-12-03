"""payment-service configuration."""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class PaymentSettings(BaseServiceSettings):
    service_name: str = "payment-service"
    service_port: int = 8008

    # Online-payment gateway. "simulated" completes instantly with no external
    # call (dev/demo); "razorpay" drives a real Razorpay order + signature
    # verification. The switch means the same endpoints work in both modes, so
    # the UI is built and tested now and flips to live by setting these keys.
    payment_provider: str = "simulated"  # "simulated" | "razorpay"
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""
    # The schools (slugs or ids, comma-separated) that may use the simulated
    # provider on a production server: the demo school(s) only. Everywhere else
    # in production a "simulated" payment would mark a real bill paid with no
    # money moving, so it is refused. Outside production it is always allowed.
    simulated_payment_schools: str = ""


@lru_cache
def get_settings() -> PaymentSettings:
    return PaymentSettings()  # type: ignore[call-arg]
