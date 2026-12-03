"""Green Valley's bus network: 14 routes out of the east Bengaluru localities
the families live in (people_data.LOCALITIES), run by 12 buses and 2 vans, with
a spare bus kept for breakdowns and the annual fitness test.

Stop times are worked out from the map, not typed in: each route reaches the
school gate at 07:50 and leaves it at 14:05, the bus covers about 18 km/h of
road (1.4 times the straight line) and waits two minutes at a stop. So the
morning pickups get earlier the farther out a stop is, and the afternoon drop
runs the same road backwards.
"""
from __future__ import annotations

import math

SCHOOL = (12.9716, 77.7499)
ARRIVE, LEAVE = (7, 50), (14, 5)

# (label, registration, model, seats, gps id)
VEHICLES = [
    ("Bus 1", "KA53C4417", "Tata Starbus Ultra 41", 41, "GV-GPS-01"),
    ("Bus 2", "KA53D2290", "Ashok Leyland Lynx Smart 41", 41, "GV-GPS-02"),
    ("Bus 3", "KA01AF7731", "Tata Starbus Ultra 41", 41, "GV-GPS-03"),
    ("Bus 4", "KA51AB3108", "Eicher Skyline Pro 41", 41, "GV-GPS-04"),
    ("Bus 5", "KA53E6624", "Ashok Leyland Lynx Smart 41", 41, "GV-GPS-05"),
    ("Bus 6", "KA53F1187", "Tata Starbus Ultra 41", 41, "GV-GPS-06"),
    ("Bus 7", "KA53F3542", "Ashok Leyland Lynx Smart 41", 41, "GV-GPS-07"),
    ("Bus 8", "KA03AE9065", "Eicher Skyline Pro 41", 41, "GV-GPS-08"),
    ("Bus 9", "KA53G2218", "Tata Starbus Ultra 41", 41, "GV-GPS-09"),
    ("Bus 10", "KA53G4870", "Ashok Leyland Lynx Smart 41", 41, "GV-GPS-10"),
    ("Bus 11", "KA51AD6634", "Tata Starbus Ultra 41", 41, "GV-GPS-11"),
    ("Bus 12", "KA53H0291", "Eicher Skyline Pro 41", 41, "GV-GPS-12"),
    ("Van 1", "KA03MN8452", "Force Traveller 20", 20, "GV-GPS-13"),
    ("Van 2", "KA53MD2716", "Force Traveller 20", 20, "GV-GPS-14"),
    ("Bus 13 (spare)", "KA53B1906", "Tata Starbus 32", 32, "GV-GPS-15"),
]
SPARE = 14

# Pickup points per locality, farthest from school first within a locality.
STOPS = {
    "Channasandra": [("Channasandra Railway Gate", 12.9938, 77.7489), ("Channasandra Circle", 12.9905, 77.7562)],
    "Whitefield": [("Whitefield Main Road (Forum Shantiniketan)", 12.9880, 77.7290)],
    "Kadugodi Tank Road": [("Belathur Junction", 13.0041, 77.7626), ("Kadugodi Tank Road", 12.9978, 77.7588)],
    "Hope Farm": [("Hope Farm Junction", 12.9837, 77.7525)],
    "Kadugodi": [("Seegehalli Gate", 13.0049, 77.7722), ("Kadugodi Bus Stand", 12.9946, 77.7614)],
    "ITPL Main Road": [("Pattandur Agrahara", 12.9876, 77.7245), ("ITPL Main Gate", 12.9858, 77.7366)],
    "Marathahalli": [("Munnekolala", 12.9488, 77.7136), ("Marathahalli Bridge", 12.9569, 77.7011),
                     ("AECS Layout", 12.9641, 77.7110)],
    "Kundalahalli": [("Kundalahalli Gate", 12.9634, 77.7155)],
    "Doddanekundi": [("Karthik Nagar", 12.9653, 77.6941), ("Doddanekundi Junction", 12.9714, 77.6969)],
    "Brookefield": [("Brookefield Main Road (Ramesh Nagar)", 12.9606, 77.7188), ("Brookefield Mall", 12.9667, 77.7181)],
    "Ramamurthy Nagar": [("Kalkere", 13.0279, 77.6801), ("Ramamurthy Nagar Signal", 13.0154, 77.6765)],
    "KR Puram": [("Battarahalli", 13.0208, 77.7068), ("KR Puram Railway Station", 13.0012, 77.6965)],
    "Mahadevapura": [("Mahadevapura (Phoenix Marketcity)", 12.9965, 77.6967)],
    "Hoodi": [("Hoodi Railway Station", 12.9985, 77.7213), ("Hoodi Circle", 12.9927, 77.7160)],
    "Gunjur": [("Gunjur Village", 12.9203, 77.7369), ("Gunjur Palya", 12.9265, 77.7300)],
    "Varthur": [("Varthur Kodi", 12.9406, 77.7432), ("Siddapura Junction", 12.9550, 77.7455),
                ("Immadihalli Road", 12.9622, 77.7553)],
    "Bellandur": [("Bellandur Gate", 12.9257, 77.6762), ("Kadubeesanahalli", 12.9369, 77.6974),
                  ("Panathur Junction", 12.9378, 77.7114)],
    "HAL 2nd Stage": [("HAL 2nd Stage (100 Ft Road)", 12.9719, 77.6489), ("Murugeshpalya", 12.9576, 77.6567)],
    "Indiranagar": [("Indiranagar CMH Road", 12.9784, 77.6408)],
    "Hennur": [("Hennur Cross", 13.0358, 77.6431), ("Horamavu Signal", 13.0273, 77.6609),
               ("TC Palya Main Road", 13.0178, 77.7007)],
}
# (route name, vehicle index, localities in the order the bus picks them up)
PLAN = [
    ("Route 1 - Channasandra / Whitefield", 0, ["Channasandra", "Whitefield"]),
    ("Route 2 - Belathur / Hope Farm", 1, ["Kadugodi Tank Road", "Hope Farm"]),
    ("Route 3 - Kadugodi / ITPL", 2, ["Kadugodi", "ITPL Main Road"]),
    ("Route 4 - Marathahalli", 3, ["Marathahalli"]),
    ("Route 5 - Doddanekundi / Kundalahalli", 4, ["Doddanekundi", "Kundalahalli"]),
    ("Route 6 - Brookefield", 12, ["Brookefield"]),
    ("Route 7 - Ramamurthy Nagar", 5, ["Ramamurthy Nagar"]),
    ("Route 8 - KR Puram", 6, ["KR Puram"]),
    ("Route 9 - Mahadevapura / Hoodi", 7, ["Mahadevapura", "Hoodi"]),
    ("Route 10 - Gunjur", 8, ["Gunjur"]),
    ("Route 11 - Varthur", 13, ["Varthur"]),
    ("Route 12 - Bellandur / Panathur", 9, ["Bellandur"]),
    ("Route 13 - Indiranagar / HAL", 10, ["Indiranagar", "HAL 2nd Stage"]),
    ("Route 14 - Hennur / Horamavu", 11, ["Hennur"]),
]
# How likely a child from a locality takes the bus: low next to the school, high far out.
TAKE_UP = {"Whitefield": 0.1, "Hope Farm": 0.35, "ITPL Main Road": 0.3, "Kundalahalli": 0.5, "Brookefield": 0.45,
           "Hoodi": 0.45, "Kadugodi": 0.5, "Mahadevapura": 0.5, "Varthur": 0.5, "Doddanekundi": 0.5,
           "Kadugodi Tank Road": 0.55, "Bellandur": 0.55}
DEMO_ROUTE, DEMO_STOP = 5, "Brookefield Mall"


def km(a: tuple, b: tuple) -> float:
    """Road distance: 1.4 x the straight line."""
    la1, ln1, la2, ln2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((ln2 - ln1) / 2) ** 2
    return 1.4 * 2 * 6371 * math.asin(math.sqrt(h))


def _hhmm(minutes: float) -> str:
    m = int(round(minutes))
    return f"{m // 60:02d}:{m % 60:02d}"


def build() -> tuple[list, dict]:
    """ROUTES as [(name, vehicle index, [(stop, lat, lng, pickup, drop, km to school)])] and
    BOARDS as {locality: (route index, [stop names], take-up)}."""
    routes, boards = [], {}
    for ri, (name, vi, locs) in enumerate(PLAN):
        pts = [s for loc in locs for s in STOPS[loc]]
        # minutes from each stop to the gate along the route
        left = 0.0
        path = [(p[1], p[2]) for p in pts] + [SCHOOL]
        to_gate = []
        for i in range(len(pts) - 1, -1, -1):
            left += km(path[i], path[i + 1]) / 18 * 60 + 2
            to_gate.append(left)
        to_gate.reverse()
        dist = []
        acc = 0.0
        for i in range(len(pts) - 1, -1, -1):
            acc += km(path[i], path[i + 1])
            dist.append(acc)
        dist.reverse()
        arrive, leave = ARRIVE[0] * 60 + ARRIVE[1], LEAVE[0] * 60 + LEAVE[1]
        stops = [(p[0], p[1], p[2], _hhmm(arrive - t), _hhmm(leave + t), round(d, 1))
                 for p, t, d in zip(pts, to_gate, dist)]
        routes.append((name, vi, stops))
        for loc in locs:
            boards[loc] = (ri, [s[0] for s in STOPS[loc]], TAKE_UP.get(loc, 0.6))
    return routes, boards


ROUTES, BOARDS = build()
CONTRACT_DRIVERS = [("Manjunath Gowda", "9845012734"), ("Ramesh Naik", "9741203389"), ("Syed Imran", "9880461275"),
                    ("Venkatesh Reddy", "9886034417"), ("Basavaraj Patil", "9743118820"), ("Shivakumar H.", "9900417263"),
                    ("Anthony Raj", "9845290071"), ("Nagaraj K.", "9731640552"), ("Mohammed Rafiq", "9880913346"),
                    ("Suresh Babu", "9448021975"), ("Prakash Shetty", "9620347718")]
ATTENDANTS = ["Lakshmamma", "Gowramma", "Shanthamma", "Parvathi", "Saroja", "Yashodha", "Manjula", "Kamala",
              "Rathnamma", "Jayamma", "Sumithra", "Nirmala", "Vasantha", "Leelavathi", "Pushpa"]
