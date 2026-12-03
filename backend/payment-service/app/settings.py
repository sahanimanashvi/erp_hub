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
    # A simulated payment marks a bill paid with no money moving. It is allowed
    # only when this is switched on explicitly (PAYMENTS_ALLOW_SIMULATED=1) AND
    # the server is not production. Off by default: ENVIRONMENT itself defaults
    # to "development", so a production box that forgot to set it used to accept
    # simulated payments for every school.
    payments_allow_simulated: bool = False


@lru_cache
def get_settings() -> PaymentSettings:
    return PaymentSettings()  # type: ignore[call-arg]
