"""A UPI ID (VPA): its shape, and whether its handle is a UPI app's or bank's.

Fee Settings' Verify VPA (Principal BUG-71) checks the school's UPI ID before it
is saved, because a mistyped one puts a QR on every fee counter that pays nobody,
or somebody else. Only a payment provider can say whether an ID is *active* and
whose it is; payment-service asks Razorpay when this server has Razorpay keys.
Without them, this is what can honestly be checked:

- the shape ``name@handle`` (name: 2-256 of letters, digits, ``. _ -``), and
- that the handle after ``@`` is one a UPI app or bank issues (``@okaxis`` is
  Google Pay on Axis Bank, ``@ybl`` PhonePe, ``@sbi`` SBI...). A typo such as
  ``@okaxix`` or ``@gmail.com`` is caught here.

It does not prove the account exists: the screen says "format checked", never
"active". erp-service refuses to save a changed UPI ID that fails this
(app/setting_rules.py), so a check in the browser is not the only line.

``UPI_HANDLES`` is the list of handles NPCI's member apps and banks issue. A
real handle missing from it would be refused; add it here.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

VPA_SHAPE = re.compile(r"([A-Za-z0-9._-]{2,256})@([A-Za-z][A-Za-z0-9]{1,63})")

# handle -> who issues it (the app, and the bank behind it where it is not the app's own)
UPI_HANDLES: dict[str, str] = {
    # Google Pay
    "okaxis": "Google Pay (Axis Bank)",
    "okhdfcbank": "Google Pay (HDFC Bank)",
    "okicici": "Google Pay (ICICI Bank)",
    "oksbi": "Google Pay (SBI)",
    "okbizaxis": "Google Pay for Business (Axis Bank)",
    "okbizicici": "Google Pay for Business (ICICI Bank)",
    # PhonePe
    "ybl": "PhonePe (Yes Bank)",
    "ibl": "PhonePe (ICICI Bank)",
    "axl": "PhonePe (Axis Bank)",
    # Paytm
    "paytm": "Paytm",
    "ptyes": "Paytm (Yes Bank)",
    "ptaxis": "Paytm (Axis Bank)",
    "pthdfc": "Paytm (HDFC Bank)",
    "ptsbi": "Paytm (SBI)",
    "pytm": "Paytm",
    # Amazon Pay
    "apl": "Amazon Pay (Axis Bank)",
    "yapl": "Amazon Pay (Yes Bank)",
    "rapl": "Amazon Pay (RBL Bank)",
    "amazonpay": "Amazon Pay",
    # WhatsApp
    "waaxis": "WhatsApp (Axis Bank)",
    "wahdfcbank": "WhatsApp (HDFC Bank)",
    "waicici": "WhatsApp (ICICI Bank)",
    "wasbi": "WhatsApp (SBI)",
    # BHIM and other apps
    "upi": "BHIM",
    "axisb": "CRED (Axis Bank)",
    "ikwik": "MobiKwik",
    "freecharge": "Freecharge",
    "jupiteraxis": "Jupiter (Axis Bank)",
    "fifederal": "Fi (Federal Bank)",
    "naviaxis": "Navi (Axis Bank)",
    "yesg": "Groww (Yes Bank)",
    "sliceaxis": "slice (Axis Bank)",
    "tapicici": "Tata Neu (ICICI Bank)",
    "superyes": "super.money (Yes Bank)",
    "goaxb": "Goibibo (Axis Bank)",
    "timecosmos": "Timepay (Cosmos Bank)",
    "abfspay": "Aditya Birla Finance",
    "ezeepay": "EzeePay",
    "pingpay": "PingPay",
    "kaypay": "KayPay",
    "payzapp": "PayZapp (HDFC Bank)",
    "pockets": "Pockets (ICICI Bank)",
    "yespay": "Yes Bank",
    "yesbankltd": "Yes Bank (BharatPe and merchants)",
    "airtel": "Airtel Payments Bank",
    "airtelpaymentsbank": "Airtel Payments Bank",
    "jio": "Jio Payments Bank",
    "jiopay": "Jio Payments Bank",
    "postbank": "India Post Payments Bank",
    "ippb": "India Post Payments Bank",
    "nsdl": "NSDL Payments Bank",
    "fino": "Fino Payments Bank",
    "finobank": "Fino Payments Bank",
    "rbl": "RBL Bank",
    "rmhdfcbank": "HDFC Bank",
    "razorpay": "Razorpay",
    "icicipay": "ICICI Bank",
    "hdfcbankjd": "HDFC Bank",
    # Banks' own handles
    "sbi": "State Bank of India",
    "hdfcbank": "HDFC Bank",
    "hdfc": "HDFC Bank",
    "icici": "ICICI Bank",
    "myicici": "ICICI Bank",
    "axisbank": "Axis Bank",
    "axis": "Axis Bank",
    "kotak": "Kotak Mahindra Bank",
    "kmbl": "Kotak Mahindra Bank",
    "kmb": "Kotak Mahindra Bank",
    "yesbank": "Yes Bank",
    "pnb": "Punjab National Bank",
    "barodampay": "Bank of Baroda",
    "bob": "Bank of Baroda",
    "boi": "Bank of India",
    "mahb": "Bank of Maharashtra",
    "cnrb": "Canara Bank",
    "canara": "Canara Bank",
    "centralbank": "Central Bank of India",
    "cboi": "Central Bank of India",
    "unionbank": "Union Bank of India",
    "uboi": "Union Bank of India",
    "unionbankofindia": "Union Bank of India",
    "indianbank": "Indian Bank",
    "indbank": "Indian Bank",
    "iob": "Indian Overseas Bank",
    "uco": "UCO Bank",
    "ucobank": "UCO Bank",
    "psb": "Punjab & Sind Bank",
    "idbi": "IDBI Bank",
    "idbibank": "IDBI Bank",
    "federal": "Federal Bank",
    "fbl": "Federal Bank",
    "idfcbank": "IDFC FIRST Bank",
    "idfcfirst": "IDFC FIRST Bank",
    "idfc": "IDFC FIRST Bank",
    "aubank": "AU Small Finance Bank",
    "indus": "IndusInd Bank",
    "induspay": "IndusInd Bank",
    "kvb": "Karur Vysya Bank",
    "kbl": "Karnataka Bank",
    "sib": "South Indian Bank",
    "tmb": "Tamilnad Mercantile Bank",
    "cub": "City Union Bank",
    "dcb": "DCB Bank",
    "dcbbank": "DCB Bank",
    "dlb": "Dhanlaxmi Bank",
    "jkb": "J&K Bank",
    "csbpay": "CSB Bank",
    "csbcash": "CSB Bank",
    "bandhan": "Bandhan Bank",
    "equitas": "Equitas Small Finance Bank",
    "esaf": "ESAF Small Finance Bank",
    "ujjivan": "Ujjivan Small Finance Bank",
    "utkarshbank": "Utkarsh Small Finance Bank",
    "suryoday": "Suryoday Small Finance Bank",
    "jsb": "Janata Sahakari Bank",
    "tjsb": "TJSB Sahakari Bank",
    "saraswat": "Saraswat Bank",
    "cosmos": "Cosmos Bank",
    "svcbank": "SVC Co-operative Bank",
    "abhy": "Abhyudaya Bank",
    "dbs": "DBS Bank",
    "hsbc": "HSBC",
    "sc": "Standard Chartered",
    "scb": "Standard Chartered",
    "citi": "Citibank",
    "citigold": "Citibank",
    "allbank": "Indian Bank (Allahabad)",
    "andb": "Union Bank (Andhra)",
    "obc": "Punjab National Bank (OBC)",
    "syndicate": "Canara Bank (Syndicate)",
    "vijb": "Bank of Baroda (Vijaya)",
    "denabank": "Bank of Baroda (Dena)",
    "lvb": "DBS Bank (Lakshmi Vilas)",
    "nkgsb": "NKGSB Co-operative Bank",
    "apgb": "Andhra Pragathi Grameena Bank",
    "kgb": "Kerala Gramin Bank",
    "barodagramin": "Baroda Gramin Bank",
}


@dataclass(frozen=True)
class VpaCheck:
    """What the shape-and-handle check found."""

    vpa: str
    """The ID as it is saved: trimmed, the handle in lower case."""
    ok: bool
    handle: str
    provider: str | None
    problem: str | None


def check_vpa(raw: str | None) -> VpaCheck:
    """The shape and the handle of a UPI ID; ``problem`` says why it fails."""
    vpa = (raw or "").strip()
    m = VPA_SHAPE.fullmatch(vpa)
    if not m:
        return VpaCheck(
            vpa,
            False,
            "",
            None,
            "That does not look like a UPI ID (name@bank), e.g. schoolname@okaxis.",
        )
    handle = m.group(2).lower()
    vpa = f"{m.group(1)}@{handle}"
    provider = UPI_HANDLES.get(handle)
    if provider is None:
        return VpaCheck(
            vpa,
            False,
            handle,
            None,
            f"@{handle} is not a UPI handle any UPI app or bank issues. "
            "Check the part after @ with the school's bank.",
        )
    return VpaCheck(vpa, True, handle, provider, None)


def vpa_problem(raw: str | None) -> str | None:
    """Why a UPI ID cannot be saved, or None."""
    return check_vpa(raw).problem
