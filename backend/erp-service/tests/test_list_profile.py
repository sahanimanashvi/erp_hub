"""List responses keep the keys screens read and lose the files they don't.

The regression this guards against is specific: a page of 100 staff was 215 KB,
of which 177 KB was base64 attachments no list has ever rendered — and which grow
without bound as people upload more.
"""

from __future__ import annotations

from app.list_profile import slim, slim_row

DOCX = "data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,"
PNG = "data:image/png;base64,"


def test_the_small_keys_every_list_screen_reads_survive():
    """department, category, payroll, hostel, transport — the portals read these
    straight off a list row, so slimming must not touch them."""
    p = {
        "department": "Science", "category": "OBC", "class": "VIII",
        "payroll": {"basicSalary": 42000}, "hostel": "Nilgiri", "transport": "Route 3",
        "designation": "HOD", "joiningDate": "2019-04-01",
    }
    assert slim(p) == p


def test_attachments_are_replaced_by_their_count():
    p = {"department": "Science", "documents": [
        {"name": "contract.docx", "url": DOCX + "U" * 60_000},
        {"name": "id.png", "url": PNG + "U" * 20_000},
    ]}
    out = slim(p)
    assert "documents" not in out
    assert out["documents_count"] == 2          # enough for a "2 documents" badge
    assert out["department"] == "Science"


def test_an_inlined_file_anywhere_is_dropped_not_just_documents():
    """The rule is about the shape of the value, not a list of known key names —
    a new feature inlining a blob under a new key must not reopen the hole."""
    out = slim({"signatureImage": PNG + "U" * 30_000, "name": "Asha"})
    assert "signatureImage" not in out
    assert out["signatureImage_inline"] is True
    assert out["name"] == "Asha"


def test_a_real_url_is_left_alone():
    """Once files move to storage a photo is a short URL, and must pass through."""
    p = {"photoUrl": "https://cdn.example.com/staff/abc.jpg"}
    assert slim(p) == p


def test_a_tiny_data_uri_is_left_alone():
    """A 1x1 spacer or an icon is not the problem and is not worth the surgery."""
    p = {"icon": PNG + "iVBORw0KGgo="}
    assert slim(p) == p


def test_missing_present_and_empty_are_three_different_answers():
    # No photo at all: the key simply is not there.
    assert "photoUrl_inline" not in slim({"name": "A"})
    # A photo that is too big to send in a list: say so, so the UI can offer to
    # fetch it rather than render "no photo".
    assert slim({"photoUrl": PNG + "U" * 5_000})["photoUrl_inline"] is True
    # An explicitly empty photo stays empty rather than becoming "inline".
    assert slim({"photoUrl": None}) == {"photoUrl": None}


def test_empty_documents_do_not_produce_a_count():
    assert slim({"documents": []}) == {}


def test_slim_row_does_not_mutate_the_caller():
    row = {"id": "1", "profile": {"documents": [{"url": DOCX + "U" * 5_000}]}}
    out = slim_row(row)
    assert out["profile"] == {"documents_count": 1}
    assert row["profile"]["documents"], "the ORM-serialized row must be untouched"


def test_a_row_without_a_profile_passes_straight_through():
    row = {"id": "1", "name": "A"}
    assert slim_row(row) is row


def test_none_and_empty_profiles_are_safe():
    assert slim(None) == {}
    assert slim({}) == {}
    assert slim_row({"id": "1", "profile": None})["profile"] == {}
