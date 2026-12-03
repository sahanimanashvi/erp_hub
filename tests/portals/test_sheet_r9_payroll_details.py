"""Bug sheet round 9 (Principal Portal), Employee Payroll Details.

BUG-19: Bank was a free-text box. It is a searchable list of Indian banks (a bank
not listed is typed and kept), and a typed IFSC fills it from its first four
letters unless the office picked another bank.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
PAGE = WEB / "app" / "(principal)" / "app" / "(app)" / "employee-salary" / "payroll-details" / "page.tsx"
BANKS = WEB / "portals" / "principal" / "lib" / "indian-banks.ts"


def test_bank_is_a_list_that_also_takes_a_typed_bank() -> None:
    src = PAGE.read_text(encoding="utf-8")
    assert "options={BANK_OPTIONS}" in src
    assert "allowCustom" in src
    assert 'onChange={(e) => bk("bank_name", e.target.value)}' not in src


def test_an_ifsc_names_its_bank_without_overriding_a_picked_one() -> None:
    src = PAGE.read_text(encoding="utf-8")
    assert "onChange={(e) => setIfsc(" in src
    assert 'const keep = prev && prev !== bankOfIfsc(d.bank.ifsc ?? "");' in src
    banks = BANKS.read_text(encoding="utf-8")
    for name, code in (("State Bank of India", "SBIN"), ("HDFC Bank", "HDFC"), ("Axis Bank", "UTIB"), ("ICICI Bank", "ICIC")):
        assert f'{{ name: "{name}", ifsc: "{code}" }}' in banks
