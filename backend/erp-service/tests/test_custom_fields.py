"""The custom-field engine: types, rules, and what a save does to the bag.

Master spec §5. A school defines its own fields and no migration runs, so the
correctness that matters is entirely in the validation and in the merge — a value
that coerces wrongly is stored wrongly for ever, and a merge that replaces when
it should have merged silently erases a field another screen owns.
"""

from __future__ import annotations

import os

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://u:p@localhost/db")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-0123456789abcdef")
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest  # noqa: E402
from skolar_common.custom_fields import (  # noqa: E402
    ENTITY_KEYS,
    FIELD_TYPES,
    VALUES_KEY,
    column_for,
    merge_into_bag,
    validate_key,
    validate_values,
    values_of,
    visible_to,
)


class Def:
    """A definition, without a database behind it."""

    def __init__(self, key, label=None, data_type="text", required=False,
                 default_value=None, options=None, validation=None, visibility=None,
                 active=True):
        self.field_key = key
        self.label = label or key
        self.data_type = data_type
        self.required = required
        self.default_value = default_value
        self.options = options or []
        self.validation = validation or {}
        self.visibility = visibility or {}
        self.active = active


# ---- keys ----

def test_a_key_is_an_identifier_not_a_label():
    assert validate_key("previous_school") == "previous_school"
    for bad in ("Previous School", "1st_school", "school.name", "école", "", "a" * 41):
        with pytest.raises(ValueError):
            validate_key(bad)


def test_the_values_key_itself_is_reserved():
    with pytest.raises(ValueError):
        validate_key(VALUES_KEY)


# ---- types ----

def test_text_number_and_decimal():
    defs = [Def("a"), Def("n", data_type="number"), Def("d", data_type="decimal")]
    cleaned, errors = validate_values(defs, {"a": 5, "n": "42", "d": "12.50"})
    assert errors == []
    assert cleaned == {"a": "5", "n": 42, "d": 12.5}


def test_a_number_that_is_not_one_is_a_field_error_not_a_crash():
    cleaned, errors = validate_values([Def("age", "Age", "number")], {"age": "old"})
    assert cleaned == {}
    assert [(e.field, e.message) for e in errors] == [("age", "Age must be a whole number")]


def test_boolean_accepts_what_a_form_actually_sends():
    d = [Def("b", data_type="boolean")]
    for raw, expected in (("yes", True), ("no", False), (True, True), ("1", True), ("0", False)):
        cleaned, errors = validate_values(d, {"b": raw})
        assert errors == [], raw
        assert cleaned["b"] is expected, raw


def test_dates_are_stored_as_iso_strings_so_the_bag_stays_json():
    cleaned, errors = validate_values([Def("dob", data_type="date")], {"dob": "2011-04-09"})
    assert errors == [] and cleaned == {"dob": "2011-04-09"}
    _, errors = validate_values([Def("dob", "Date of birth", "date")], {"dob": "09/04/2011"})
    assert "must be a date" in errors[0].message


def test_email_phone_and_url_are_checked():
    defs = [Def("e", data_type="email"), Def("p", data_type="phone"), Def("u", data_type="url")]
    _, errors = validate_values(defs, {"e": "not-an-email", "p": "!!", "u": "skolar.com"})
    assert {e.field for e in errors} == {"e", "p", "u"}
    cleaned, errors = validate_values(
        defs, {"e": "a@b.co", "p": "+91 98765 43210", "u": "https://skolar.com"}
    )
    assert errors == [] and len(cleaned) == 3


def test_select_refuses_a_value_that_is_not_a_choice_and_names_the_choices():
    d = [Def("house", "House", "select", options=[{"value": "red", "label": "Red"},
                                                  {"value": "blue", "label": "Blue"}])]
    _, errors = validate_values(d, {"house": "green"})
    assert "must be one of: red, blue" in errors[0].message
    cleaned, errors = validate_values(d, {"house": "red"})
    assert errors == [] and cleaned == {"house": "red"}


def test_multiselect_takes_a_list_and_a_single_value():
    d = [Def("langs", "Languages", "multiselect",
             options=[{"value": "hi", "label": "Hindi"}, {"value": "en", "label": "English"}])]
    cleaned, _ = validate_values(d, {"langs": ["hi", "en"]})
    assert cleaned == {"langs": ["hi", "en"]}
    cleaned, _ = validate_values(d, {"langs": "hi"})
    assert cleaned == {"langs": ["hi"]}
    _, errors = validate_values(d, {"langs": ["hi", "fr"]})
    assert "fr is not one of its choices" in errors[0].message


def test_every_declared_type_can_hold_a_plausible_value():
    samples = {
        "text": "x", "textarea": "x", "number": "1", "decimal": "1.5",
        "date": "2026-01-01", "datetime": "2026-01-01T09:00:00", "boolean": "yes",
        "select": "a", "multiselect": ["a"], "file": "key/abc.pdf", "image": "key/a.png",
        "email": "a@b.co", "phone": "9876543210", "url": "https://a.co",
    }
    assert set(samples) == set(FIELD_TYPES), "a new type needs a sample here"
    for t, raw in samples.items():
        opts = [{"value": "a", "label": "A"}] if t in {"select", "multiselect"} else []
        cleaned, errors = validate_values([Def("f", data_type=t, options=opts)], {"f": raw})
        assert errors == [], (t, errors and errors[0].message)
        assert "f" in cleaned


# ---- rules ----

def test_min_and_max_apply_to_numbers():
    d = [Def("marks", "Marks", "number", validation={"min": 0, "max": 100})]
    assert validate_values(d, {"marks": "50"})[1] == []
    assert "cannot be more than 100" in validate_values(d, {"marks": "150"})[1][0].message
    assert "cannot be less than 0" in validate_values(d, {"marks": "-1"})[1][0].message


def test_lengths_and_patterns_apply_to_text():
    d = [Def("aadhaar", "Aadhaar number", "text",
             validation={"min_length": 12, "max_length": 12, "pattern": r"^\d{12}$",
                         "pattern_message": "Aadhaar number is 12 digits"})]
    assert validate_values(d, {"aadhaar": "123456789012"})[1] == []
    assert "at least 12" in validate_values(d, {"aadhaar": "1234"})[1][0].message
    assert validate_values(d, {"aadhaar": "abcdefghijkl"})[1][0].message == (
        "Aadhaar number is 12 digits"
    )


def test_a_broken_pattern_a_school_typed_does_not_make_the_field_unfillable():
    d = [Def("x", "X", "text", validation={"pattern": "([unclosed"})]
    assert validate_values(d, {"x": "anything"})[1] == []


# ---- required, defaults and partial saves ----

def test_a_required_field_missing_on_create_is_an_error():
    d = [Def("aadhaar", "Aadhaar number", required=True)]
    cleaned, errors = validate_values(d, {})
    assert cleaned == {} and errors[0].message == "Aadhaar number is required"


def test_a_required_field_untouched_on_an_edit_is_left_alone():
    # The value already on the record is not being changed, so nothing is wrong.
    d = [Def("aadhaar", "Aadhaar number", required=True)]
    cleaned, errors = validate_values(d, {"other": 1}, partial=True)
    assert cleaned == {} and errors == []


def test_a_required_field_cleared_on_an_edit_is_still_an_error():
    d = [Def("aadhaar", "Aadhaar number", required=True)]
    _, errors = validate_values(d, {"aadhaar": ""}, partial=True)
    assert errors[0].message == "Aadhaar number is required"


def test_a_default_fills_a_field_nobody_answered():
    d = [Def("house", data_type="select", default_value="red",
             options=[{"value": "red", "label": "Red"}])]
    cleaned, errors = validate_values(d, {})
    assert errors == [] and cleaned == {"house": "red"}


def test_an_inactive_definition_is_not_collected_or_required():
    d = [Def("old", "Old field", required=True, active=False)]
    assert validate_values(d, {})[1] == []
    assert validate_values(d, {"old": "x"})[0] == {}


def test_a_value_with_no_definition_is_dropped():
    # A field the school retired must stop travelling with every save, or the bag
    # grows for ever and an export grows a column nobody can explain.
    cleaned, errors = validate_values([Def("kept")], {"kept": "a", "retired": "b"})
    assert cleaned == {"kept": "a"} and errors == []


def test_every_error_is_reported_not_just_the_first():
    d = [Def("a", "A", "number", required=True), Def("b", "B", "email", required=True)]
    _, errors = validate_values(d, {"a": "x", "b": "y"})
    assert {e.field for e in errors} == {"a", "b"}


# ---- the bag ----

def test_values_live_under_the_reserved_key_beside_the_forms_own_fields():
    bag = merge_into_bag({"bloodGroup": "B+"}, {"aadhaar": "1"})
    assert bag == {"bloodGroup": "B+", VALUES_KEY: {"aadhaar": "1"}}
    assert values_of(bag) == {"aadhaar": "1"}


def test_a_merge_keeps_fields_another_screen_owns():
    bag = merge_into_bag({VALUES_KEY: {"aadhaar": "1", "house": "red"}}, {"house": "blue"})
    assert values_of(bag) == {"aadhaar": "1", "house": "blue"}


def test_replace_is_for_a_form_that_speaks_for_every_field():
    bag = merge_into_bag({VALUES_KEY: {"aadhaar": "1", "house": "red"}},
                         {"house": "blue"}, replace=True)
    assert values_of(bag) == {"house": "blue"}


def test_a_cleared_field_is_removed_rather_than_stored_as_null():
    bag = merge_into_bag({VALUES_KEY: {"house": "red"}}, {"house": None})
    assert values_of(bag) == {}


def test_values_of_an_empty_bag_is_empty_not_an_error():
    assert values_of(None) == {} and values_of({}) == {}


# ---- visibility and entities ----

def test_no_roles_configured_means_everyone_sees_the_field():
    assert visible_to(Def("a"), "parent") is True
    assert visible_to(Def("a"), None) is True


def test_roles_configured_means_only_those_roles():
    d = Def("salary_band", visibility={"roles": ["principal", "hr"]})
    assert visible_to(d, "hr") is True
    assert visible_to(d, "teacher") is False
    assert visible_to(d, None) is False


def test_every_entity_names_the_column_its_answers_live_in():
    assert {column_for(e) for e in ENTITY_KEYS} == {"profile", "extra"}
    with pytest.raises(KeyError):
        column_for("invoice")


def test_choices_are_each_kept_once_and_blank_ones_dropped():
    """Principal BUG-343: ' , , ,' is no choices; 'Hindi, hindi' is one."""
    from app.api.routes.custom_fields import distinct_options

    assert distinct_options([{"value": " Hindi ", "label": "Hindi"}, {"value": "hindi", "label": "hindi"},
                             {"value": "English", "label": "English"}]) == [
        {"value": "Hindi", "label": "Hindi"}, {"value": "English", "label": "English"}]
    assert distinct_options([{"value": " ", "label": " "}]) == []
