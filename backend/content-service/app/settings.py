"""content-service configuration.

The bank has its own database (``CONTENT_DATABASE_URL``), not the ERP's: it holds
no school data and is dumped, restored and synced on its own. Unset, the service
still loads but answers 503, and every tutor call goes to the model as before.
"""

from functools import lru_cache

from skolar_common.config import BaseServiceSettings


class ContentSettings(BaseServiceSettings):
    service_name: str = "content-service"
    service_port: int = 8010

    content_database_url: str = ""

    # A stored doubt is a candidate answer when it matches this well: word overlap
    # (match.text_score) or, when the caller sends a vector, cosine. Word overlap
    # cannot tell "zero polynomial" from "zero of a polynomial", so unless the
    # wording is the same the caller confirms the candidate before serving it.
    faq_match: float = 0.67
    embed_match: float = 0.85
    # Flags that take an item off the air until a reviewer looks: one for an
    # unreviewed item, a few for a reviewed one.
    flag_limit_unreviewed: int = 1
    flag_limit_published: int = 3

    # The bucket the bank's uploaded files live in (app/storage.py). Its own,
    # not STORAGE_PROVIDER: that setting is global to the one :8000 process and
    # would move every ERP upload at once. No bucket = the upload route 503s and
    # the rest of the bank is unaffected.
    content_s3_bucket: str = ""
    content_s3_endpoint_url: str = ""
    content_s3_access_key_id: str = ""
    content_s3_secret_access_key: str = ""
    content_s3_region: str = ""
    content_s3_prefix: str = "content"
    # What one uploaded file may weigh. A chapter PDF is a few MB.
    content_upload_max_mb: int = 40


@lru_cache
def get_settings() -> ContentSettings:
    return ContentSettings()  # type: ignore[call-arg]
