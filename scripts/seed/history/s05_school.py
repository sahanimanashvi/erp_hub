"""The school's own profile, the setup a school that has run for years has filled
in, and its public website.

* **schools row**: office phone, the content board code ("cbse", the code
  content_context.py reads) and a back-dated created_at (the account was opened
  before go-live, 2024-03-22). The address and city are demo_school.py's.
* **general** (Setup > School Profile & Branding): every field the profile
  requires, in the shapes setting_rules.profile_problem holds a save to; the
  preferences the rest of the seed already lives by (Mon-Fri, the bell 08:00 to
  13:45, two terms, April sessions, 33% pass mark); brand colours and a crest
  logo drawn here (Pillow), so the checklist's Branding item is done.
  Principal: Dr. Sunanda Rao, s10_plan.PRINCIPAL (the HR step's EMP-000).
* **print_header_footer** and the two **ID card** templates, which a school
  that prints report cards and ID cards has saved.
* **Website**: site_settings on the Heritage template with the real school's
  facts in content AND published_content, published; six published pages
  (home, about, admissions, academics, facilities, contact). The home page has
  only a hero block, so the template's designed home (principal's desk,
  academics, figures, notices, admissions panel) renders under it. No
  photographs: none can be made honestly, so the template's gradient stands in.

Seed-owned rows: site_media named ``green-valley-crest.png``; site pages by slug.
"""
from __future__ import annotations

import base64
import io
from datetime import date, timedelta

import target
from ctx import Ctx

try:
    from s10_plan import PRINCIPAL
except Exception:  # pragma: no cover - the HR plan is the source when present
    PRINCIPAL = {"first_name": "Sunanda", "last_name": "Rao", "qualification": "M.Sc., M.Ed., Ph.D.",
                 "joining": date(2016, 4, 1)}

BLUE, ORANGE = "#0A55EB", "#F26522"
NAME = target.SCHOOL_NAME
# The crest's and letterhead's monogram: "GV" for Green Valley School.
INITIALS = "".join(w[0] for w in NAME.replace(" School", "").split()[:2]).upper() or "S"
PHONE = "8028453310"            # 080-2845 3310, as the profile stores an Indian number: 10 digits
EMAIL = "office@greenvalley.edu"
ADMISSIONS_EMAIL = "admissions@greenvalley.edu"
AFFILIATION = "830412"          # CBSE affiliation number
CBSE_SCHOOL_NO = "45218"
UDISE = "29200807412"
SOCIETY_REG = "SOR-BLR-412-2008"
ESTABLISHED = 2009
ADDRESS = "12 Lakeview Road, Whitefield"
PINCODE = "560066"
LAT, LNG = 12.9716, 77.7499     # s15_operations.SCHOOL_LAT/LNG, the transport map's
# A real principal (target.py) by the name their login shows, with no title made up.
PRINCIPAL_NAME = (target.PRINCIPAL_NAME if PRINCIPAL.get("real")
                  else f"Dr. {PRINCIPAL['first_name']} {PRINCIPAL['last_name']}")
ACCOUNT_OPENED = date(2024, 3, 15)
LOGO_FILE = "green-valley-crest.png"


def run(ctx: Ctx) -> None:
    cur = ctx.cur
    cur.execute("""UPDATE schools SET phone=%s, board='cbse', address=coalesce(address, %s),
                          city=coalesce(city, 'Bengaluru'),
                          created_at=least(created_at, %s)
                    WHERE id=%s""", (PHONE, ADDRESS, ctx.at(ACCOUNT_OPENED, 11), ctx.school))
    logo_png = _logo_png()
    logo_url = "data:image/png;base64," + base64.b64encode(logo_png).decode() if logo_png else None

    _general(ctx, logo_url)
    _print_and_cards(ctx, logo_url)
    media_id = _media(ctx, logo_png)
    _website(ctx, media_id)


# ── profile ────────────────────────────────────────────────────────────────────
def _general(ctx: Ctx, logo_url: str | None) -> None:
    value = {
        "schoolName": NAME, "schoolCode": "GVS-BLR-01", "board": "CBSE",
        # regNo is what the site prints as "CBSE Affiliation No." and the
        # profile's own Registration / Affiliation box; documents read the
        # society registration separately (doc_issue.py: registration_no wins).
        "regNo": AFFILIATION, "affiliation_no": AFFILIATION, "registration_no": SOCIETY_REG,
        "cbseSchoolNo": CBSE_SCHOOL_NO, "udiseCode": UDISE,
        "legalName": "Green Valley Education Society (Regd.)",
        "email": EMAIL, "phone": PHONE, "website": "www.greenvalley.edu",
        "address": ADDRESS, "city": "Bengaluru", "state": "Karnataka", "country": "India",
        "pincode": PINCODE, "latitude": LAT, "longitude": LNG,
        "principalName": PRINCIPAL_NAME,
        "timezone": "Asia/Kolkata (UTC +05:30)", "dateFormat": "DD-MM-YYYY", "language": "English",
        "currency": "Indian Rupee (₹)", "numberFormat": "1,23,456.78", "timeFormat": "12-Hour (02:30 PM)",
        "academicYear": ctx.current.name, "sessionStartsIn": "April", "terms": "2 Terms",
        "weekStartsOn": "Monday", "workingDays": ["Mon", "Tue", "Wed", "Thu", "Fri"],
        "classTiming": "08:00 AM - 01:45 PM",
        "attendanceType": "Daily", "resultFormat": "Percentage", "passingMarks": "33", "passingGrade": "D",
        "primaryColor": BLUE, "secondaryColor": ORANGE,
        "letterhead": "Formal Crest", "idCard": "Default ID Card", "certificate": "Academic Certificate",
        "showOnDocs": True,
    }
    if logo_url:
        value.update({"logoUrl": logo_url, "logoName": LOGO_FILE})
    ctx.setting("general", value)
    ctx.count("profile fields", len(value))


def _print_and_cards(ctx: Ctx, logo_url: str | None) -> None:
    ctx.setting("print_header_footer", {
        "enabled": True,
        "header": {
            "showLogo": True, "logoUrl": logo_url or "", "logoLabel": INITIALS, "logoPos": "Left",
            "headerLayout": "Standard", "showName": True, "schoolName": NAME,
            "tagline": f"Affiliated to CBSE, New Delhi · Affiliation No. {AFFILIATION} · School No. {CBSE_SCHOOL_NO}",
            "addressLine": f"{ADDRESS}, Bengaluru, Karnataka {PINCODE}",
            "contactLine": f"080-2845 3310 · {EMAIL} · www.greenvalley.edu",
            "separator": True, "lineStyle": "Solid", "lineColor": BLUE,
            "docs": ["Report Cards", "Fee Receipts", "Certificates", "Letters"],
            "logoSize": "Medium", "nameSize": "Medium",
        },
        "footer": {
            "footerText": "This is a computer-generated document.", "showPageNumber": True,
            "pageFormat": "Page X of Y", "showSignatory": True, "signatoryLabel": "Principal",
            "showSeal": True, "sealNote": "For school use only", "contactRepeat": False,
            "footerAlign": "Center", "signatureUrl": "",
        },
        "page": {"paperSize": "A4", "orientation": "Portrait",
                 "margins": {"top": 15, "bottom": 15, "left": 15, "right": 15},
                 "colorMode": "Color", "bodyFont": "Inter", "bodyColor": "#0b1220"},
    })
    fields = ["photo", "name", "classDesig", "idNo", "blood", "address", "phone", "validTill"]
    ctx.setting("id_card_template", {"theme": "wave", "accent": "blue", "customHex": BLUE,
                                     "orientation": "Portrait", "cardSize": "CR80",
                                     "fields": [{"key": k, "on": True} for k in fields]})
    ctx.setting("staff_id_card_template", {"theme": "band", "accent": "blue", "customHex": BLUE,
                                           "orientation": "Portrait", "cardSize": "CR80",
                                           "fields": [{"key": k, "on": k != "address"} for k in fields]})
    ctx.count("setup documents", 3)


# ── logo ───────────────────────────────────────────────────────────────────────
def _logo_png() -> bytes | None:
    """A crest in the school's colours: deterministic bytes, so re-runs match."""
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        return None
    s = 512
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Shield
    top, mid, bottom = 40, 300, 472
    shield = [(76, top), (436, top), (436, mid), (256, bottom), (76, mid)]
    d.polygon(shield, fill=BLUE)
    d.line(shield + [shield[0]], fill="#073FB0", width=10)
    # The valley: two orange hills under a rising sun
    d.pieslice([196, 150, 316, 270], 180, 360, fill=ORANGE)
    d.polygon([(96, 300), (190, 220), (256, 268), (322, 210), (416, 300), (256, 456)], fill="white")
    d.polygon([(130, 318), (200, 262), (256, 300), (312, 256), (382, 318), (256, 430)], fill=ORANGE)
    try:
        font = ImageFont.load_default(size=118)
    except TypeError:
        font = ImageFont.load_default()
    d.text((256, 106), INITIALS, font=font, fill="white", anchor="mm")
    out = io.BytesIO()
    img.resize((256, 256), Image.LANCZOS).save(out, format="PNG", optimize=True)
    return out.getvalue()


def _media(ctx: Ctx, png: bytes | None):
    if not png:
        return None
    key = base64.b64encode(png).decode()
    ctx.cur.execute("DELETE FROM site_media WHERE school_id=%s AND filename=%s AND md5(storage_key) <> md5(%s)",
                    (ctx.school, LOGO_FILE, key))
    ctx.cur.execute("""INSERT INTO site_media (school_id, storage_key, filename, content_type, size_bytes,
                                               width, height, alt_text, uploaded_by, created_at, updated_at)
                       VALUES (%s,%s,%s,'image/png',%s,256,256,%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                    (ctx.school, key, LOGO_FILE, len(png), f"{NAME} crest", ctx.principal,
                     ctx.at(date(2024, 3, 20), 15), ctx.at(date(2024, 3, 20), 15)))
    ctx.count("site media")
    return ctx.one("SELECT id FROM site_media WHERE school_id=%s AND md5(storage_key)=md5(%s)", (ctx.school, key))


# ── website ────────────────────────────────────────────────────────────────────
def _facts(ctx: Ctx) -> dict:
    """Figures the site states, read from the data so the site and the ERP agree."""
    students = ctx.one("SELECT count(*) FROM students WHERE school_id=%s AND status='active'", (ctx.school,)) or 0
    teachers = ctx.one("""SELECT count(*) FROM staff WHERE school_id=%s AND status='active'
                           AND designation ILIKE '%%Teacher%%'""", (ctx.school,)) or 0
    sections = ctx.one("""SELECT count(*) FROM sections s JOIN classes c ON c.id=s.class_id
                           WHERE c.academic_year_id=%s""", (ctx.current.id,)) or 0
    lead = {}
    for designation in ("Vice Principal", "Academic Coordinator", "Administrative Officer", "Counsellor"):
        lead[designation] = [r[0] for r in ctx.all(
            """SELECT first_name || ' ' || last_name FROM staff WHERE school_id=%s AND status='active'
                AND designation=%s ORDER BY employee_no""", (ctx.school, designation))]
    try:
        from s15_operations import ROUTES
        routes = len(ROUTES)
    except Exception:
        routes = None
    return {"students": students, "teachers": teachers, "sections": sections, "lead": lead, "routes": routes,
            "ratio": round(students / teachers) if teachers else None}


def _website(ctx: Ctx, logo_media) -> None:
    f = _facts(ctx)
    y = ctx.current.y
    published = ctx.at(date(2024, 4, 18), 17)       # the site went live the first April on Skolar
    sports = date(y, 12, 12)
    content = {
        "profile.name": NAME,
        "profile.tagline": f"Whitefield, Bengaluru · Established {ESTABLISHED} · CBSE Affiliated",
        "profile.crest": "GV",
        "profile.address": f"{ADDRESS}\nBengaluru, Karnataka {PINCODE}",
        "profile.phone": "School Office · 080-2845 3310",
        "profile.affiliation": f"CBSE Affiliation No. {AFFILIATION}\nSchool No. {CBSE_SCHOOL_NO} · UDISE {UDISE}",
        "profile.contact": [{"line": "Office: 080-2845 3310"}, {"line": f"Admissions: {ADMISSIONS_EMAIL}"},
                            {"line": EMAIL}, {"line": "Mon-Fri, 8:00 AM - 3:30 PM"}],
        "hero.eyebrow": f"Nursery to Class 12 · CBSE · Since {ESTABLISHED}",
        "hero.heading": "A neighbourhood school with *room to grow*.",
        "hero.subheading": ("Small sections, teachers who stay, and a day that ends at 1:45 so there is "
                            "time to play, read and rest."),
        "hero.buttons": [{"label": "Admissions", "href": "/admissions"}, {"label": "Visit the school", "href": "/contact"}],
        "block.quick_links": [
            {"numeral": "I", "title": "Admissions 2027-28", "note": "Enquiries open from 1 October", "href": "/admissions"},
            {"numeral": "II", "title": "Academics", "note": "Curriculum, assessment and streams", "href": "/academics"},
            {"numeral": "III", "title": "Campus & facilities", "note": "Labs, library, transport", "href": "/facilities"},
            {"numeral": "IV", "title": "Reach us", "note": "Office hours, directions, phone", "href": "/contact"},
        ],
        "principal.name": PRINCIPAL_NAME,
        "principal.designation": f"Principal since {PRINCIPAL.get('joining', date(2016, 4, 1)).year} · {PRINCIPAL.get('qualification', '')}".strip(" ·"),
        "principal.pull_quote": "We would rather a child understood one idea well than memorised ten.",
        "principal.message": (
            "Green Valley began in 2009 with four classrooms and the belief that a school should feel like "
            "part of its neighbourhood. Many of our families have sent two children to us, and a good number "
            "of our teachers have been here longer than our oldest students.\n\n"
            "We follow the CBSE curriculum, but we measure ourselves by whether a child leaves us curious, "
            "kind and able to work with others. Our sections are small, our teachers know each family, and "
            "we keep parents in the loop every week, not only on result day.\n\n"
            "If you are thinking of joining us, come and see a school day for yourself."),
        "academics.heading": "From first words to board examinations",
        "academics.streams": [
            {"label": "Foundational", "title": "Nursery to Class 2",
             "body": "Play-based learning in English and Hindi, with rhymes, art and movement every day.",
             "points": "Phonics and early reading\nNumber sense through play\nMusic, movement and art daily"},
            {"label": "Primary & Middle", "title": "Classes 3 to 8",
             "body": "NCERT-based, with projects and a weekly library period for every section.",
             "points": "Hindi from Nursery; Sanskrit from Class 6\nComputer Science from Class 1\nUnit tests and term examinations"},
            {"label": "Secondary", "title": "Classes 9 and 10",
             "body": "Board preparation without cramming: practicals, pre-boards and mentoring.",
             "points": "CBSE Class 10 board\nPre-board in January\nCareer counselling in Class 10"},
            {"label": "Senior Secondary", "title": "Classes 11 and 12",
             "body": "Two streams: Science (PCM/PCB) and Commerce.",
             "points": "Physics, Chemistry, Biology labs\nAccountancy, Business Studies, Economics\nCBSE Class 12 board"},
        ],
        "block.stats": [
            {"figure": str(ESTABLISHED), "caption": "Year founded"},
            {"figure": str(f["students"]), "caption": "Students this session"},
            {"figure": str(f["teachers"]), "caption": "Teachers"},
            {"figure": f"1:{f['ratio']}" if f["ratio"] else "", "caption": "Teacher to student ratio"},
        ],
        "notices.list": [
            {"day": f"{sports.day:02d}", "month": sports.strftime("%b"), "title": "Annual Sports Day",
             "body": "House events on the main ground from 8:30 AM. Parents are welcome.", "tag": "All families"},
            {"day": "01", "month": "Dec", "title": f"Admissions {y + 1}-{(y + 2) % 100:02d} open",
             "body": "Enquiry forms for Nursery to Class 9 and Class 11 at the office or online.", "tag": "Admissions"},
            {"day": "11", "month": "Jan", "title": "Pre-Board Examination, Classes 10 and 12",
             "body": "The datesheet is shared with students and parents through the app.", "tag": "Classes 10 & 12"},
        ],
        "block.admission_summary": [
            {"label": "Classes", "value": "Nursery to Class 12"},
            {"label": "Age for Nursery", "value": "3 years by 31 March"},
            {"label": "Enquiries", "value": "From 1 October"},
            {"label": "Interaction", "value": "January, by appointment"},
            {"label": "Session begins", "value": "1 April"},
        ],
    }
    content = {k: v for k, v in content.items() if v not in ("", None)}
    ctx.cur.execute("""
        INSERT INTO site_settings (school_id, template_key, theme, content, published_content, status,
                                   published_at, published_by, created_at, updated_at)
        VALUES (%s,'heritage',%s,%s,%s,'published',%s,%s,%s,%s)
        ON CONFLICT (school_id) DO UPDATE SET template_key='heritage', theme=EXCLUDED.theme,
            content=EXCLUDED.content, published_content=EXCLUDED.published_content, status='published',
            published_at=EXCLUDED.published_at, published_by=EXCLUDED.published_by,
            created_at=EXCLUDED.created_at, updated_at=EXCLUDED.updated_at""",
        (ctx.school, _j({}), _j(content), _j(content), published, ctx.principal,
         ctx.at(date(2024, 4, 2), 16), ctx.at(ctx.not_future(date(y, 11, 2)), 12)))
    ctx.count("site settings")

    for order, page in enumerate(_pages(f, y)):
        sections = page["sections"]
        pid = ctx.one("""SELECT id FROM site_pages WHERE school_id=%s AND parent_id IS NULL AND slug=%s""",
                      (ctx.school, page["slug"]))
        values = (page["title"], page["nav"], page["slug"] == "home", True, order, _j(page["content"]),
                  _j(page["content"]), "published", _j(page["seo"]), _j(sections), _j(sections),
                  ctx.at(date(2024, 4, 2) + timedelta(days=order), 15))
        if pid:
            ctx.cur.execute("""UPDATE site_pages SET title=%s, nav_label=%s, is_home=%s, show_in_nav=%s, sort_order=%s,
                                      content=%s, published_content=%s, status=%s, seo=%s, sections=%s,
                                      published_sections=%s, created_at=%s, updated_at=now() WHERE id=%s""",
                            (*values, pid))
        else:
            ctx.cur.execute("""INSERT INTO site_pages (title, nav_label, is_home, show_in_nav, sort_order, content,
                                      published_content, status, seo, sections, published_sections, created_at,
                                      school_id, slug)
                               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                            (*values, ctx.school, page["slug"]))
        ctx.count("site pages")
    # One home page only: a page some earlier run (or the template) marked home stays a page.
    ctx.cur.execute("UPDATE site_pages SET is_home=false WHERE school_id=%s AND is_home AND slug<>'home'", (ctx.school,))


def _j(v):
    from ctx import Jsonb
    return Jsonb(v)


def _block(i: str, kind: str, **content) -> dict:
    return {"id": i, "type": kind, "content": content, "visible": True}


def _pages(f: dict, y: int) -> list[dict]:
    nxt = f"{y + 1}-{(y + 2) % 100:02d}"
    routes_txt = f"{f['routes']} bus routes" if f.get("routes") else "Bus routes"
    lead = f.get("lead") or {}
    team = [["Principal", PRINCIPAL_NAME]]
    for role, label in (("Vice Principal", "Vice Principal"), ("Academic Coordinator", "Academic Coordinator"),
                        ("Administrative Officer", "Administrative Officer"), ("Counsellor", "Counsellor")):
        team += [[label, n] for n in lead.get(role, [])]
    return [
        {"slug": "home", "title": "Home", "nav": "Home",
         "content": {"hero": {"heading": "A neighbourhood school with *room to grow*."}},
         "seo": {"title": f"{NAME}, Whitefield, Bengaluru | CBSE school, Nursery to Class 12",
                 "description": "A CBSE school in Whitefield, Bengaluru, since 2009: Nursery to Class 12, "
                                "Science and Commerce streams, school transport."},
         "sections": [_block("home-hero", "hero", layout="banner",
                             eyebrow=f"Nursery to Class 12 · CBSE · Since {ESTABLISHED}",
                             heading="A neighbourhood school with *room to grow*.",
                             subheading="Small sections, teachers who stay, and a day that ends at 1:45 so there "
                                        "is time to play, read and rest.",
                             buttons=[{"label": "Admissions", "href": "/admissions"},
                                      {"label": "Visit the school", "href": "/contact"}])]},
        {"slug": "about", "title": "About Us", "nav": "About",
         "content": {"hero": {"heading": "About Green Valley", "sub": f"A CBSE school in Whitefield since {ESTABLISHED}."}},
         "seo": {"title": f"About | {NAME}", "description": "Our history, our principal and how the school is run."},
         "sections": [
             _block("about-story", "rich_text", heading="Our story", body=(
                 f"Green Valley School opened in June {ESTABLISHED} on Lakeview Road with four classrooms, "
                 "forty-one children and six teachers. The first Class 10 batch sat the CBSE board in 2016 and "
                 "the senior secondary wing, with Science and Commerce, opened in 2018.\n\n"
                 "The school is run by the Green Valley Education Society, a registered not-for-profit society "
                 "of parents and educators. Fees are reviewed once a year by the managing committee and "
                 "published to families in March.\n\n"
                 "We are affiliated to the Central Board of Secondary Education, New Delhi "
                 f"(Affiliation No. {AFFILIATION}, School No. {CBSE_SCHOOL_NO}).")),
             _block("about-values", "cards", heading="What we hold to", cards=[
                 {"label": "Teaching", "title": "Understanding first", "body": "Concepts before shortcuts, and time to ask why."},
                 {"label": "Care", "title": "Every child known", "body": "A class teacher who knows each family, and a counsellor on campus."},
                 {"label": "Community", "title": "Parents as partners", "body": "Weekly updates in the app, and teachers a message away."},
             ]),
             _block("about-stats", "stats", figures=[
                 {"figure": str(ESTABLISHED), "caption": "Founded"},
                 {"figure": str(f["students"]), "caption": "Students"},
                 {"figure": str(f["sections"]), "caption": "Sections, Nursery to 12"},
                 {"figure": str(f["teachers"]), "caption": "Teachers"},
             ]),
             _block("about-team", "table", heading="School leadership",
                    columns=[{"label": "Role"}, {"label": "Name"}],
                    rows=team),
         ]},
        {"slug": "admissions", "title": "Admissions", "nav": "Admissions",
         "content": {"hero": {"heading": f"Admissions {nxt}", "sub": "Nursery to Class 9, and Class 11."}},
         "seo": {"title": f"Admissions {nxt} | {NAME}", "description": "Age criteria, process, documents and fees."},
         "sections": [
             _block("adm-process", "rich_text", heading="How admission works", body=(
                 f"Enquiries for {nxt} open on 1 October. Fill in the enquiry form at the school office or "
                 "online; the admissions office calls you within two working days to fix a visit.\n\n"
                 "For Nursery to Class 2 there is no test: we meet the child and parents together. For Class 3 "
                 "upwards there is a short interaction in English and Mathematics, in January.\n\n"
                 "Seats are offered in February, and a place is confirmed once the admission fee is paid.")),
             _block("adm-age", "table", heading="Age criteria (as on 31 March)",
                    columns=[{"label": "Class"}, {"label": "Age"}],
                    rows=[["Nursery", "3 years"], ["LKG", "4 years"], ["UKG", "5 years"], ["Class 1", "6 years"]]),
             _block("adm-docs", "cards", heading="Documents to bring", cards=[
                 {"label": "Identity", "title": "Birth certificate", "body": "And the child's Aadhaar card, if issued."},
                 {"label": "Records", "title": "Previous school", "body": "Last report card, and the transfer certificate before joining."},
                 {"label": "Family", "title": "Parents' ID and address", "body": "Aadhaar or passport, and a recent utility bill."},
             ]),
             _block("adm-faq", "faq", heading="Questions parents ask", items=[
                 {"question": "Is there school transport?", "answer": f"Yes. {routes_txt} cover Kadugodi, Hope Farm, Marathahalli, Brookefield, KR Puram, Hoodi and Varthur; the fee depends on the stop."},
                 {"question": "Is there a hostel?", "answer": "Green Valley Residency boards a small number of pupils from Class 6 to 12, in a boys' block and a girls' block."},
                 {"question": "What are the school timings?", "answer": "8:00 AM to 1:45 PM, Monday to Friday. Saturdays are off except for events."},
                 {"question": "Do you admit mid-session?", "answer": "Where a seat is free, yes, usually on a family's transfer to Bengaluru."},
                 {"question": "Which languages are taught?", "answer": "English and Hindi throughout; Sanskrit from Class 6 to 8."},
             ]),
             _block("adm-cta", "cta", heading="Visit the school", body="Come for a morning and see a school day.",
                    button_label="Contact the office", button_href="/contact"),
         ]},
        {"slug": "academics", "title": "Academics", "nav": "Academics",
         "content": {"hero": {"heading": "Academics", "sub": "The CBSE curriculum, taught for understanding."}},
         "seo": {"title": f"Academics | {NAME}", "description": "Curriculum, assessment and streams."},
         "sections": [
             _block("acad-stages", "cards", heading="Stages", cards=[
                 {"label": "Nursery - UKG", "title": "Foundational", "body": "Play-based, with phonics, numbers, music and movement."},
                 {"label": "Classes 1 - 5", "title": "Primary", "body": "English, Hindi, Mathematics, EVS, Computer Science, Art & Craft and PE."},
                 {"label": "Classes 6 - 8", "title": "Middle", "body": "Science and Social Science; Sanskrit as a third language."},
                 {"label": "Classes 9 - 12", "title": "Secondary", "body": "Board years, with Science (PCM/PCB) and Commerce in 11 and 12."},
             ]),
             _block("acad-assess", "table", heading="Assessment calendar",
                    columns=[{"label": "Assessment"}, {"label": "When"}, {"label": "Marks"}],
                    rows=[["Unit Test 1", "Mid-July", "25"], ["Half-Yearly Examination", "September", "80 + 20 internal"],
                          ["Unit Test 2", "Late November", "25"], ["Pre-Board (Classes 10, 12)", "January", "80"],
                          ["Annual Examination", "Late February", "80 + 20 internal"]]),
             _block("acad-text", "rich_text", heading="Reporting to parents", body=(
                 "Marks, report cards and attendance are in the parent app the day they are published. "
                 "Parent-teacher meetings follow each term examination.\n\n"
                 "The pass mark is 33 per cent in each subject; grades follow the CBSE nine-point scale.")),
         ]},
        {"slug": "facilities", "title": "Facilities", "nav": "Facilities",
         "content": {"hero": {"heading": "Campus and facilities", "sub": "Lakeview Road, Whitefield."}},
         "seo": {"title": f"Facilities | {NAME}", "description": "Labs, library, sports, transport and health."},
         "sections": [
             _block("fac-cards", "cards", heading="On campus", cards=[
                 {"label": "Science", "title": "Physics, Chemistry and Biology labs", "body": "Each with its own lab assistant; practicals from Class 6."},
                 {"label": "Computing", "title": "Computer lab", "body": "Computer Science is taught from Class 1 to Class 12."},
                 {"label": "Reading", "title": "Library", "body": "A lending library open every school day, with a library period for every section."},
                 {"label": "Sport", "title": "Main ground", "body": "Sports Day, house matches and PE for every class, every week."},
                 {"label": "Health", "title": "Infirmary and counselling", "body": "A full-time school nurse, and a counsellor for students and parents."},
                 {"label": "Transport", "title": "School buses", "body": f"{routes_txt} across east Bengaluru, morning and afternoon."},
                 {"label": "Boarding", "title": "Green Valley Residency", "body": "Boys' and girls' blocks for pupils of Classes 6 to 12, each with a warden."},
             ]),
         ]},
        {"slug": "contact", "title": "Contact Us", "nav": "Contact",
         "content": {"hero": {"heading": "Contact us", "sub": "The office is open Monday to Friday, 8:00 AM to 3:30 PM."}},
         "seo": {"title": f"Contact | {NAME}", "description": "Address, phone, e-mail and directions."},
         "sections": [
             _block("contact-card", "contact", heading="School office",
                    address=f"{NAME}\n{ADDRESS}\nBengaluru, Karnataka {PINCODE}",
                    phone="080-2845 3310", email=EMAIL, show_form="no"),
             _block("contact-map", "map", heading="Find us",
                    query=f"{NAME}, {ADDRESS}, Bengaluru {PINCODE}", zoom="15",
                    label="Off ITPL Main Road, 400 m from Hope Farm junction", directions="Get directions"),
         ]},
    ]
