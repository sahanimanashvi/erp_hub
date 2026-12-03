"""Reference data for believable people in east Bengaluru, where Green Valley is.

Everything is invented. Phone numbers and e-mail addresses use the same shapes as
the demo seed (e-mail on example.com, which can never reach a real inbox).
"""
from __future__ import annotations

import random

MEN = """Rajesh Suresh Ramesh Mahesh Prakash Anil Sunil Vijay Sanjay Manoj Arun Ashok
Deepak Rakesh Naveen Praveen Srinivas Venkatesh Girish Harish Kiran Mohan Ravi
Satish Shankar Vinod Ajay Amit Rahul Sandeep Nitin Pradeep Raghu Murali Gopal
Sudhir Vivek Anand Dinesh Ganesh Karthik Sachin Vikram Abhishek Imran Faisal
Joseph Thomas Francis Gurpreet Harpreet Alok Jagadish Nagaraj Puneeth Shivakumar""".split()
WOMEN = """Lakshmi Priya Kavitha Sunitha Anitha Deepa Rekha Shobha Geetha Asha Divya
Pooja Neha Swati Sneha Shweta Ritu Meena Usha Radha Vidya Bhavana Shilpa Roopa
Savitha Sushma Jyothi Padma Nandini Archana Madhavi Sangeetha Smitha Vani Preethi
Ramya Sowmya Harini Farah Nazia Mary Sheela Simran Manpreet Anjali Chaitra""".split()

LOCALITIES = [  # (locality, pincode)
    ("Whitefield", "560066"), ("Hope Farm", "560066"), ("ITPL Main Road", "560066"),
    ("Kadugodi", "560067"), ("Marathahalli", "560037"), ("Brookefield", "560037"),
    ("Mahadevapura", "560048"), ("Hoodi", "560048"), ("KR Puram", "560036"),
    ("Varthur", "560087"), ("Gunjur", "560087"), ("Bellandur", "560103"),
    ("Kundalahalli", "560037"), ("Doddanekundi", "560037"), ("HAL 2nd Stage", "560008"),
    ("Indiranagar", "560038"), ("Ramamurthy Nagar", "560016"), ("Hennur", "560043"),
    ("Kadugodi Tank Road", "560067"), ("Channasandra", "560067"),
]
STREETS = ["1st Cross", "2nd Cross", "3rd Main", "4th Cross", "5th Main", "8th Cross", "Temple Road",
           "School Road", "Lake Road", "Church Street", "Ganapathi Temple Street", "BEML Layout",
           "Prestige Shantiniketan", "Brigade Metropolis", "Sobha Dream Acres", "Purva Riviera",
           "Ferns Paradise", "Mantri Tranquil", "SJR Watermark", "Adarsh Palm Retreat"]

OCCUPATIONS_M = ["Software Engineer", "Business", "Bank Officer", "Doctor", "Civil Engineer", "Teacher",
                 "Government Service", "Chartered Accountant", "Sales Manager", "IT Consultant",
                 "Shop Owner", "Driver", "Electrician", "Army Officer", "Architect", "Lawyer",
                 "Project Manager", "Pharmacist", "Contractor", "Self-employed"]
OCCUPATIONS_F = ["Homemaker", "Homemaker", "Homemaker", "Software Engineer", "Teacher", "Doctor",
                 "Nurse", "Bank Officer", "HR Manager", "Business", "Designer", "Lecturer",
                 "Government Service", "Accountant", "Self-employed"]
QUALIFICATIONS = ["Graduate", "Post Graduate", "Graduate", "B.E. / B.Tech", "MBA", "Diploma",
                  "12th Pass", "10th Pass", "Doctorate", "B.Com", "M.Sc"]

PREVIOUS_SCHOOLS = ["Delhi Public School, Whitefield", "Kendriya Vidyalaya, ASC Centre",
                    "Ryan International School, Kundalahalli", "Vibgyor High, Marathahalli",
                    "Sri Chaitanya Techno School, Hoodi", "National Public School, Indiranagar",
                    "St. Joseph's Indian High School", "Narayana e-Techno School, Varthur",
                    "Orchids The International School, Mahadevapura", "Little Flower Public School"]
# Where children went after leaving, as the TC reason gives it.
LEAVING_REASONS = [
    "Family relocated to Hyderabad", "Family relocated to Pune", "Parent transferred to Chennai",
    "Family moved abroad (Dubai)", "Moved closer to home (Electronic City)",
    "Joined PU college after Class 10", "Joined PU college after Class 10", "Joined PU college after Class 10",
    "Shifted to state board school", "Parent transferred to Delhi",
]

RELIGIONS = ["Hindu"] * 14 + ["Muslim"] * 3 + ["Christian"] * 2 + ["Sikh", "Jain", "Buddhist"]
CATEGORIES = ["General"] * 10 + ["OBC"] * 6 + ["SC"] * 2 + ["ST", "EWS", "EWS"]
BLOOD = ["O+"] * 7 + ["B+"] * 6 + ["A+"] * 5 + ["AB+"] * 2 + ["O-", "A-", "B-", "AB-"]

# Verhoeff tables, so a seeded Aadhaar number passes the checksum like a real one.
_D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
      [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
      [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
      [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]]
_P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
      [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
      [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]]
_INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9]


def aadhaar(rng: random.Random) -> str:
    body = str(rng.randint(2, 9)) + "".join(str(rng.randint(0, 9)) for _ in range(10))
    c = 0
    for i, ch in enumerate(reversed(body)):
        c = _D[c][_P[(i + 1) % 8][int(ch)]]
    return body + str(_INV[c])


def mobile(rng: random.Random) -> str:
    return str(rng.choice([9, 8, 7, 6])) + "".join(str(rng.randint(0, 9)) for _ in range(9))


def address(rng: random.Random) -> tuple[str, str]:
    """(address line, pincode)."""
    loc, pin = rng.choice(LOCALITIES)
    street = rng.choice(STREETS)
    if any(w in street for w in ("Prestige", "Brigade", "Sobha", "Purva", "Ferns", "Mantri", "SJR", "Adarsh")):
        line = f"Flat {rng.randint(1, 18)}{rng.randint(0, 1)}{rng.randint(1, 9)}, {street}, {loc}"
    else:
        line = f"No. {rng.randint(3, 480)}, {street}, {loc}"
    return f"{line}, Bengaluru", pin
