"""India's states and union territories, and their main cities (generated
from one list with frontend/website/portals/principal/lib/india-places.ts).

Shared, because two services check a school's place: the ERP's School Profile
(erp-service setting_rules) and the super admin's Add School, whose state, city
and pincode seed that profile at provisioning (tenancy-service).

A city named here belongs to its state: "New Delhi" saved under "Uttar Pradesh"
is refused (Principal BUG-292). A city not named here is accepted as typed.
"""

from __future__ import annotations

STATE_CITIES: dict[str, list[str]] = {
    "Andhra Pradesh": [
        "Visakhapatnam",
        "Vijayawada",
        "Guntur",
        "Nellore",
        "Kurnool",
        "Tirupati",
        "Kakinada",
        "Rajahmundry",
        "Anantapur",
        "Amaravati"
    ],
    "Arunachal Pradesh": [
        "Itanagar",
        "Naharlagun",
        "Pasighat",
        "Tawang"
    ],
    "Assam": [
        "Guwahati",
        "Dispur",
        "Silchar",
        "Dibrugarh",
        "Jorhat",
        "Tezpur",
        "Nagaon"
    ],
    "Bihar": [
        "Patna",
        "Gaya",
        "Bhagalpur",
        "Muzaffarpur",
        "Darbhanga",
        "Purnia",
        "Arrah",
        "Begusarai"
    ],
    "Chhattisgarh": [
        "Raipur",
        "Bhilai",
        "Bilaspur",
        "Korba",
        "Durg",
        "Rajnandgaon"
    ],
    "Goa": [
        "Panaji",
        "Margao",
        "Vasco da Gama",
        "Mapusa",
        "Ponda"
    ],
    "Gujarat": [
        "Ahmedabad",
        "Surat",
        "Vadodara",
        "Rajkot",
        "Bhavnagar",
        "Jamnagar",
        "Gandhinagar",
        "Junagadh",
        "Anand"
    ],
    "Haryana": [
        "Gurugram",
        "Gurgaon",
        "Faridabad",
        "Panipat",
        "Ambala",
        "Rohtak",
        "Hisar",
        "Karnal",
        "Sonipat",
        "Panchkula"
    ],
    "Himachal Pradesh": [
        "Shimla",
        "Dharamshala",
        "Mandi",
        "Solan",
        "Kullu",
        "Manali"
    ],
    "Jharkhand": [
        "Ranchi",
        "Jamshedpur",
        "Dhanbad",
        "Bokaro",
        "Hazaribagh",
        "Deoghar"
    ],
    "Karnataka": [
        "Bengaluru",
        "Bangalore",
        "Mysuru",
        "Mysore",
        "Mangaluru",
        "Hubballi",
        "Belagavi",
        "Kalaburagi",
        "Davanagere",
        "Shivamogga"
    ],
    "Kerala": [
        "Thiruvananthapuram",
        "Kochi",
        "Kozhikode",
        "Thrissur",
        "Kollam",
        "Kannur",
        "Alappuzha",
        "Palakkad"
    ],
    "Madhya Pradesh": [
        "Bhopal",
        "Indore",
        "Jabalpur",
        "Gwalior",
        "Ujjain",
        "Sagar",
        "Rewa",
        "Satna"
    ],
    "Maharashtra": [
        "Mumbai",
        "Pune",
        "Nagpur",
        "Nashik",
        "Thane",
        "Aurangabad",
        "Solapur",
        "Kolhapur",
        "Navi Mumbai",
        "Amravati"
    ],
    "Manipur": [
        "Imphal",
        "Thoubal",
        "Churachandpur"
    ],
    "Meghalaya": [
        "Shillong",
        "Tura",
        "Jowai"
    ],
    "Mizoram": [
        "Aizawl",
        "Lunglei",
        "Champhai"
    ],
    "Nagaland": [
        "Kohima",
        "Dimapur",
        "Mokokchung"
    ],
    "Odisha": [
        "Bhubaneswar",
        "Cuttack",
        "Rourkela",
        "Berhampur",
        "Sambalpur",
        "Puri",
        "Balasore"
    ],
    "Punjab": [
        "Ludhiana",
        "Amritsar",
        "Jalandhar",
        "Patiala",
        "Bathinda",
        "Mohali",
        "Pathankot"
    ],
    "Rajasthan": [
        "Jaipur",
        "Jodhpur",
        "Udaipur",
        "Kota",
        "Ajmer",
        "Bikaner",
        "Alwar",
        "Bhilwara"
    ],
    "Sikkim": [
        "Gangtok",
        "Namchi",
        "Gyalshing"
    ],
    "Tamil Nadu": [
        "Chennai",
        "Coimbatore",
        "Madurai",
        "Tiruchirappalli",
        "Salem",
        "Tirunelveli",
        "Erode",
        "Vellore",
        "Thoothukudi"
    ],
    "Telangana": [
        "Hyderabad",
        "Warangal",
        "Nizamabad",
        "Karimnagar",
        "Khammam",
        "Secunderabad"
    ],
    "Tripura": [
        "Agartala",
        "Udaipur (Tripura)",
        "Dharmanagar"
    ],
    "Uttar Pradesh": [
        "Lucknow",
        "Kanpur",
        "Ghaziabad",
        "Agra",
        "Varanasi",
        "Meerut",
        "Prayagraj",
        "Allahabad",
        "Noida",
        "Greater Noida",
        "Bareilly",
        "Aligarh",
        "Moradabad",
        "Gorakhpur",
        "Jhansi"
    ],
    "Uttarakhand": [
        "Dehradun",
        "Haridwar",
        "Roorkee",
        "Haldwani",
        "Rudrapur",
        "Rishikesh",
        "Nainital"
    ],
    "West Bengal": [
        "Kolkata",
        "Howrah",
        "Durgapur",
        "Asansol",
        "Siliguri",
        "Bardhaman",
        "Kharagpur"
    ],
    "Andaman and Nicobar Islands": [
        "Port Blair"
    ],
    "Chandigarh": [
        "Chandigarh"
    ],
    "Dadra and Nagar Haveli and Daman and Diu": [
        "Daman",
        "Diu",
        "Silvassa"
    ],
    "Delhi": [
        "New Delhi",
        "Delhi",
        "Dwarka",
        "Rohini"
    ],
    "Jammu and Kashmir": [
        "Srinagar",
        "Jammu",
        "Anantnag",
        "Baramulla"
    ],
    "Ladakh": [
        "Leh",
        "Kargil"
    ],
    "Lakshadweep": [
        "Kavaratti"
    ],
    "Puducherry": [
        "Puducherry",
        "Pondicherry",
        "Karaikal"
    ]
}

INDIAN_STATES = list(STATE_CITIES)

# Cities that name a single state; "Udaipur" (Rajasthan) and "Amaravati" are left
# to their spelt-out forms where two states share the name.
CITY_STATE: dict[str, str] = {}
_seen: dict[str, int] = {}
for _s, _cs in STATE_CITIES.items():
    for _c in _cs:
        _seen[_c.lower()] = _seen.get(_c.lower(), 0) + 1
        CITY_STATE[_c.lower()] = _s
for _c, _n in _seen.items():
    if _n > 1:
        CITY_STATE.pop(_c, None)


# Common short forms and older names, each to its state (lenient matching, see
# canonical_state): UP, MP, TN, WB, J&K, NCT of Delhi, Orissa, Pondicherry...
STATE_ALIASES: dict[str, list[str]] = {
    "Andhra Pradesh": [
        "AP"
    ],
    "Arunachal Pradesh": [
        "AR"
    ],
    "Assam": [
        "AS"
    ],
    "Bihar": [
        "BR"
    ],
    "Chhattisgarh": [
        "CG",
        "Chattisgarh",
        "Chhatisgarh"
    ],
    "Goa": [
        "GA"
    ],
    "Gujarat": [
        "GJ"
    ],
    "Haryana": [
        "HR"
    ],
    "Himachal Pradesh": [
        "HP"
    ],
    "Jharkhand": [
        "JH"
    ],
    "Karnataka": [
        "KA"
    ],
    "Kerala": [
        "KL"
    ],
    "Madhya Pradesh": [
        "MP"
    ],
    "Maharashtra": [
        "MH"
    ],
    "Manipur": [
        "MN"
    ],
    "Meghalaya": [
        "ML"
    ],
    "Mizoram": [
        "MZ"
    ],
    "Nagaland": [
        "NL"
    ],
    "Odisha": [
        "OD",
        "OR",
        "Orissa"
    ],
    "Punjab": [
        "PB"
    ],
    "Rajasthan": [
        "RJ"
    ],
    "Sikkim": [
        "SK"
    ],
    "Tamil Nadu": [
        "TN",
        "Tamilnadu"
    ],
    "Telangana": [
        "TS",
        "TG"
    ],
    "Tripura": [
        "TR"
    ],
    "Uttar Pradesh": [
        "UP"
    ],
    "Uttarakhand": [
        "UK",
        "UA",
        "Uttaranchal"
    ],
    "West Bengal": [
        "WB"
    ],
    "Andaman and Nicobar Islands": [
        "AN",
        "A&N",
        "Andaman and Nicobar",
        "Andaman & Nicobar"
    ],
    "Chandigarh": [
        "CH"
    ],
    "Dadra and Nagar Haveli and Daman and Diu": [
        "DNH",
        "DD",
        "DNHDD",
        "Daman and Diu",
        "Dadra and Nagar Haveli"
    ],
    "Delhi": [
        "DL",
        "NCT",
        "NCT of Delhi",
        "NCT Delhi",
        "New Delhi",
        "National Capital Territory of Delhi"
    ],
    "Jammu and Kashmir": [
        "JK",
        "J&K",
        "J and K",
        "Jammu & Kashmir"
    ],
    "Ladakh": [
        "LA"
    ],
    "Lakshadweep": [
        "LD"
    ],
    "Puducherry": [
        "PY",
        "Pondicherry"
    ]
}


def _key(s: str) -> str:
    """Case, spacing, "&" / "and" and punctuation do not matter."""
    import re
    s = re.sub(r"\s*&\s*", " and ", str(s or "").lower().replace(".", ""))
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    return " ".join(s.split())


_CANON: dict[str, str] = {}
for _st in STATE_CITIES:
    _CANON[_key(_st)] = _st
for _st, _al in STATE_ALIASES.items():
    for _a in _al:
        _CANON[_key(_a)] = _st


def canonical_state(raw: str) -> str | None:
    """The state or union territory ``raw`` names, spelt as the list spells it,
    or None when it names none."""
    return _CANON.get(_key(raw))


#: The GST state code: the first two digits of a GSTIN registered in that state.
GST_STATE_CODES: dict[str, str] = {
    "Jammu and Kashmir": "01", "Himachal Pradesh": "02", "Punjab": "03", "Chandigarh": "04",
    "Uttarakhand": "05", "Haryana": "06", "Delhi": "07", "Rajasthan": "08", "Uttar Pradesh": "09",
    "Bihar": "10", "Sikkim": "11", "Arunachal Pradesh": "12", "Nagaland": "13", "Manipur": "14",
    "Mizoram": "15", "Tripura": "16", "Meghalaya": "17", "Assam": "18", "West Bengal": "19",
    "Jharkhand": "20", "Odisha": "21", "Chhattisgarh": "22", "Madhya Pradesh": "23", "Gujarat": "24",
    "Dadra and Nagar Haveli and Daman and Diu": "26", "Maharashtra": "27", "Karnataka": "29",
    "Goa": "30", "Lakshadweep": "31", "Kerala": "32", "Tamil Nadu": "33", "Puducherry": "34",
    "Andaman and Nicobar Islands": "35", "Telangana": "36", "Andhra Pradesh": "37", "Ladakh": "38",
}
STATE_OF_GST_CODE = {v: k for k, v in GST_STATE_CODES.items()}
