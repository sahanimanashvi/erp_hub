"""The school-website template catalogue, and the content schema each one edits.

Source of truth for three things that must agree:

1. **What the gallery offers** — the principal picks from this list.
2. **What the editor renders** — the CMS builds its form from ``sections`` below,
   rather than hardcoding fields per template. Adding a field to a template is a
   change here, not a change to the portal.
3. **What the renderer reads** — ``frontend/school-site/lib/templates/*`` looks up
   these exact keys.

The keys come from the ``data-cms`` attributes the designer annotated the source
HTML with (``web-templates/theme-*.html``), so this file is a transcription of a
decision already made in the design, not a new invention.

**Defaults are load-bearing.** Every field carries the demo copy from the source
template. A school that picks a template and publishes immediately gets a
complete, coherent site rather than a skeleton of empty headings — they then
replace the parts that matter to them. An empty CMS field falls back to the
default, so a school can never accidentally publish a blank hero.
"""

from __future__ import annotations

from typing import Any

# ---------------------------------------------------------------------------
# Field types the editor knows how to render. Keeping this list small is
# deliberate: every new type is a new widget in the portal.
#
#   text      one-line string
#   textarea  multi-line prose
#   image     a media reference (URL today; media-library id once uploads land)
#   list      repeating group; ``item_fields`` describes one row
#   table     a grid with fixed ``columns`` and free rows
# ---------------------------------------------------------------------------


def _f(key: str, label: str, type_: str = "text", **kw: Any) -> dict:
    return {"key": key, "label": label, "type": type_, **kw}


# ---- shared sections ------------------------------------------------------
# Most templates want the same identity/contact block. Defined once and reused
# so a change to (say) the affiliation field reaches every template at once.
def _profile_section(*, crest: bool, defaults: dict) -> dict:
    logo_field = (
        _f("profile.crest", "Crest initials",
           help="Two or three letters, shown in the crest shape.")
        if crest
        else _f("profile.logo", "School logo", "image")
    )
    return {
        "key": "profile",
        "label": "School identity",
        "fields": [
            _f("profile.name", "School name"),
            _f("profile.tagline", "Tagline", help="Location, year established, board."),
            logo_field,
            _f("profile.address", "Address", "textarea"),
            _f("profile.phone", "Header phone line"),
            _f("profile.contact", "Footer contact lines", "list",
               item_fields=[_f("line", "Line")]),
            _f("profile.affiliation", "Affiliation / recognition", "textarea",
               help="Board affiliation number, school code, UDISE."),
        ],
        "defaults": defaults,
    }


def _hero_section(fields: list, defaults: dict) -> dict:
    return {"key": "hero", "label": "Hero", "fields": fields, "defaults": defaults}


_PRINCIPAL_FIELDS = [
    _f("principal.name", "Name"),
    _f("principal.designation", "Designation"),
    _f("principal.photo", "Photograph", "image"),
    _f("principal.pull_quote", "Pull quote", "textarea"),
    _f("principal.message", "Message", "textarea"),
]

_NOTICES = {
    "key": "notices",
    "label": "Notice board",
    "fields": [
        _f("notices.list", "Notices", "list",
           item_fields=[
               _f("day", "Day"), _f("month", "Month"),
               _f("title", "Title"), _f("body", "Detail", "textarea"),
               _f("tag", "Audience tag"),
           ]),
    ],
    "defaults": {
        "notices.list": [
            {"day": "14", "month": "Aug", "title": "Independence Day assembly — revised timing",
             "body": "Students to report at 7:15 a.m. in full white uniform.",
             "tag": "All Classes"},
            {"day": "08",
             "month": "Aug",
             "title": "Class XI subject change window closes 20 August",
             "body": "Applications through the parent portal only.", "tag": "Class XI"},
            {"day": "02", "month": "Aug", "title": "Term II fee schedule published",
             "body": "Payable without late fee until 15 October.", "tag": "Parents"},
        ]
    },
}

_STATS = {
    "key": "stats",
    "label": "Key figures",
    "fields": [
        _f("block.stats", "Figures", "list",
           item_fields=[_f("figure", "Figure"), _f("caption", "Caption")]),
    ],
    "defaults": {
        "block.stats": [
            {"figure": "1954", "caption": "Founded"},
            {"figure": "940", "caption": "Students on roll"},
            {"figure": "1:16", "caption": "Teacher ratio"},
            {"figure": "100%", "caption": "Class XII pass"},
        ]
    },
}

_GALLERY = {
    "key": "gallery",
    "label": "Campus gallery",
    "fields": [
        _f("gallery.featured", "Photographs", "list",
           item_fields=[_f("image", "Photograph", "image"), _f("caption", "Caption")]),
    ],
    "defaults": {
        "gallery.featured": [
            {"caption": "The Quadrangle"}, {"caption": "Senior Library"},
            {"caption": "Physics Laboratory"}, {"caption": "Athletics Ground"},
            {"caption": "Auditorium"}, {"caption": "Junior Wing"},
        ]
    },
}

_MENU = {
    "key": "menu",
    "label": "Navigation",
    "fields": [
        _f("menu.primary", "Menu items", "list",
           item_fields=[_f("label", "Label"), _f("href", "Links to")],
           help="Leave empty to build the menu from your published pages instead."),
    ],
    "defaults": {},
}


# ---------------------------------------------------------------------------
# The six templates
# ---------------------------------------------------------------------------
TEMPLATES: list[dict] = [
    # ---------------------------------------------------------------- Heritage
    {
        "key": "heritage",
        "name": "Heritage",
        "description": "Serif masthead, crest, and a notice board. For established schools "
                       "with a long record and a formal voice.",
        "best_for": "Long-established K–12 and senior secondary schools",
        "accent": "#7A1F2B",
        "palette": {"ink": "#16233F", "accent": "#B98A2E", "surface": "#EEF0F3"},
        "preview": "/templates/heritage.png",
        "sections": [
            _profile_section(crest=True, defaults={
                "profile.name": "St. Aldrin's Senior Secondary School",
                "profile.tagline": "Lucknow · Established 1954 · CBSE Affiliated",
                "profile.crest": "SA",
                "profile.address":
                    "Sector 14, Gomti Nagar Extension\nLucknow, Uttar Pradesh 226010",
                "profile.phone": "Admissions Office · +91 522 4001 900",
                "profile.affiliation":
                    "CBSE AFFILIATION NO. 2130447\n"
                    "School Code 70118 · UDISE 09151200234",
                "profile.contact": [
                    {"line": "Office: +91 522 4001 900"},
                    {"line": "Admissions: +91 522 4001 912"},
                    {"line": "office@school.edu.in"},
                    {"line": "Mon–Sat, 8:00 a.m. – 3:00 p.m."},
                ],
            }),
            _MENU,
            _hero_section(
                [
                    _f("hero.eyebrow", "Eyebrow"),
                    _f("hero.heading", "Heading", "textarea",
                       help="Wrap a phrase in *asterisks* to set it in italic gold."),
                    _f("hero.subheading", "Sub-heading", "textarea"),
                    _f("hero.image", "Background photograph", "image"),
                    _f("hero.buttons", "Buttons", "list",
                       item_fields=[_f("label", "Label"), _f("href", "Links to")]),
                ],
                {
                    "hero.eyebrow": "Seventy-two years on the same ground",
                    "hero.heading": "A school that still believes in the *slow work* of teaching.",
                    "hero.subheading":
                        "Twelve acres in Gomti Nagar. Nine hundred and forty students. "
                                       "A faculty that averages fourteen years with us.",
                    "hero.buttons": [
                        {"label": "Begin an Application", "href": "#"},
                        {"label": "Book a Campus Visit", "href": "#"},
                    ],
                },
            ),
            {
                "key": "quick_links",
                "label": "Quick links strip",
                "fields": [_f("block.quick_links", "Links", "list",
                              item_fields=[_f("numeral", "Numeral"), _f("title", "Title"),
                                           _f("note", "Note"), _f("href", "Links to")])],
                "defaults": {"block.quick_links": [
                    {"numeral": "I.",
                     "title": "Admissions",
                     "note": "Nursery & Class XI open until 30 September"},
                    {"numeral": "II.",
                     "title": "Fee Payment",
                     "note": "Term II due 15 October · pay online"},
                    {"numeral": "III.",
                     "title": "Results",
                     "note": "Board & internal results by roll number"},
                    {"numeral": "IV.",
                     "title": "Disclosure",
                     "note": "CBSE mandatory public disclosure"},
                ]},
            },
            {
                "key": "principal",
                "label": "From the Principal's desk",
                "fields": _PRINCIPAL_FIELDS,
                "defaults": {
                    "principal.name": "Dr. Meera Vaidyanathan",
                    "principal.designation": "Principal since 2011 · Ph.D. Education",
                    "principal.pull_quote":
                        "We have resisted every fashion in schooling that arrived "
                        "promising to replace the teacher. What we kept instead "
                        "was time — with each child, and enough of it.",
                    "principal.message":
                        "When parents visit us they often ask what makes us "
                        "different. The honest answer is not a facility or a "
                        "programme. It is that our sections stay at thirty, our "
                        "teachers stay for decades, and our children are known by "
                        "name in the staff room long before they are known by rank.",
                },
            },
            {
                "key": "academics",
                "label": "Streams",
                "fields": [
                    _f("academics.heading", "Section heading"),
                    _f("academics.streams", "Streams", "list",
                       item_fields=[_f("label", "Classes"), _f("title", "Stream"),
                                    _f("body", "Description", "textarea"),
                                    _f("points", "Subjects", "textarea",
                                       help="One per line.")]),
                ],
                "defaults": {
                    "academics.heading":
                        "Three streams in the senior school, one standard of attention.",
                    "academics.streams": [
                        {"label": "Classes XI–XII", "title": "Science",
                         "body": "PCM and PCB pathways with a dedicated research "
                                 "elective in Class XII.",
                         "points": "Physics, Chemistry, Mathematics\n"
                                   "Biology / Computer Science\nJEE & NEET support wing"},
                        {"label": "Classes XI–XII", "title": "Commerce",
                         "body": "Accountancy-led with an applied economics seminar "
                                 "every Saturday.",
                         "points": "Accountancy, Business Studies\n"
                                   "Economics, Mathematics\nEntrepreneurship elective"},
                        {"label": "Classes XI–XII", "title": "Humanities",
                         "body": "Our oldest stream, and the one that produces our "
                                 "debaters and lawyers.",
                         "points": "History, Political Science\n"
                                   "Psychology, Sociology\nLegal Studies elective"},
                    ],
                },
            },
            _STATS,
            _NOTICES,
            {
                "key": "admissions",
                "label": "Admissions panel",
                "fields": [
                    _f("block.admission_summary", "Rows", "list",
                       item_fields=[_f("label", "Label"), _f("value", "Value")]),
                ],
                "defaults": {"block.admission_summary": [
                    {"label": "Session", "value": "2026–27"},
                    {"label": "Entry classes", "value": "Nursery, VI, XI"},
                    {"label": "Form available", "value": "Online & office"},
                    {"label": "Registration fee", "value": "₹1,200"},
                    {"label": "Last date", "value": "30 Sept 2026"},
                    {"label": "Interaction", "value": "Oct, by appointment"},
                ]},
            },
            _GALLERY,
        ],
    },
    # -------------------------------------------------------------- Early Years
    {
        "key": "earlyyears",
        "name": "Early Years",
        "description": "Warm, rounded and photo-led, with a day-in-the-life schedule and a "
                       "safety block. Written for parents choosing a first school.",
        "best_for": "Pre-schools, play groups, and primary schools",
        "accent": "#E86A33",
        "palette": {"ink": "#3D2C29", "accent": "#E86A33", "surface": "#FFF7F0"},
        "preview": "/templates/earlyyears.png",
        "sections": [
            _profile_section(crest=False, defaults={
                "profile.name": "Little Lantern Pre-School & Primary",
                "profile.tagline": "Play group to Class V",
                "profile.address": "18 Nursery Lane, Koramangala\nBengaluru 560034",
            }),
            _MENU,
            _hero_section(
                [
                    _f("hero.badge", "Badge"),
                    _f("hero.heading", "Heading", "textarea"),
                    _f("hero.subheading", "Sub-heading", "textarea"),
                    _f("hero.gallery", "Hero photographs", "list",
                       item_fields=[_f("image", "Photograph", "image"), _f("caption", "Caption")]),
                    _f("hero.buttons", "Buttons", "list",
                       item_fields=[_f("label", "Label"), _f("href", "Links to")]),
                ],
                {
                    "hero.badge": "Admissions open · 2026–27",
                    "hero.heading": "Where the first five years are taken seriously.",
                    "hero.subheading": "Small groups, unhurried mornings, and teachers who stay.",
                },
            ),
            {
                "key": "programmes",
                "label": "Stages",
                "fields": [
                    _f("academics.heading", "Section heading"),
                    _f("academics.programmes", "Stages", "list",
                       item_fields=[_f("age", "Age range"), _f("title", "Stage"),
                                    _f("body", "Description", "textarea")]),
                ],
                "defaults": {"academics.heading": "Three stages, one gentle handover"},
            },
            {
                "key": "schedule",
                "label": "A day here",
                "fields": [
                    _f("block.daily_schedule", "Schedule", "list",
                       item_fields=[_f("time", "Time"), _f("title", "Activity"),
                                    _f("body", "Detail")]),
                ],
                "defaults": {},
            },
            {
                "key": "safety",
                "label": "Safety & care",
                "fields": [
                    _f("block.safety", "Assurances", "list",
                       item_fields=[_f("title", "Title"), _f("body", "Detail", "textarea")]),
                ],
                "defaults": {},
            },
            _STATS,
            _NOTICES,
            {
                "key": "cta",
                "label": "Closing call to action",
                "fields": [
                    _f("block.cta.heading", "Heading"),
                    _f("block.cta.body", "Body", "textarea"),
                    _f("block.cta.button", "Button label"),
                ],
                "defaults": {
                    "block.cta.heading": "Come and see a normal Tuesday.",
                    "block.cta.body":
                        "No open-day theatre — just the school on an ordinary morning.",
                    "block.cta.button": "Book a visit",
                },
            },
        ],
    },
    # ---------------------------------------------------------------- Modern
    {
        "key": "modern",
        "name": "Modern",
        "description": "Large type, generous spacing, and an outcomes-first structure with "
                       "university placements. Reads international.",
        "best_for": "IB / IGCSE and international academies",
        "accent": "#0F766E",
        "palette": {"ink": "#0B1120", "accent": "#0F766E", "surface": "#F8FAFC"},
        "preview": "/templates/modern.png",
        "sections": [
            _profile_section(crest=False, defaults={
                "profile.name": "Meridian International Academy",
                "profile.tagline": "IB Continuum · Gurugram",
            }),
            _MENU,
            _hero_section(
                [
                    _f("hero.eyebrow", "Eyebrow"),
                    _f("hero.heading", "Heading", "textarea"),
                    _f("hero.subheading", "Sub-heading", "textarea"),
                    _f("hero.image", "Background photograph", "image"),
                    _f("hero.buttons", "Buttons", "list",
                       item_fields=[_f("label", "Label"), _f("href", "Links to")]),
                ],
                {
                    "hero.heading": "Teach them to ask the *harder question*.",
                    "hero.subheading": "Nine acres in Sector 57. Four programmes. "
                                       "Six hundred students from twenty-two countries.",
                },
            ),
            {
                "key": "programmes",
                "label": "Programmes",
                "fields": [
                    _f("academics.heading", "Section heading"),
                    _f("academics.programmes", "Programmes", "list",
                       item_fields=[_f("label", "Years"), _f("title", "Programme"),
                                    _f("body", "Description", "textarea")]),
                ],
                "defaults": {"academics.heading": "Four programmes, built to hand off cleanly."},
            },
            {
                "key": "placements",
                "label": "University placements",
                "fields": [
                    _f("block.university_placements", "Destinations", "list",
                       item_fields=[_f("university", "University"), _f("detail", "Detail")]),
                ],
                "defaults": {},
            },
            {
                "key": "admission_steps",
                "label": "How to apply",
                "fields": [
                    _f("block.admission_steps", "Steps", "list",
                       item_fields=[_f("step", "Step"), _f("title", "Title"),
                                    _f("body", "Detail", "textarea")]),
                ],
                "defaults": {},
            },
            _STATS,
            _NOTICES,
            _GALLERY,
        ],
    },
    # ---------------------------------------------------- Vidya (bilingual)
    {
        "key": "vidya",
        "name": "Vidya (Bilingual)",
        "description": "Hindi and English side by side with a visitor-facing language switch, "
                       "and a plain fee table. Built for regional-medium schools.",
        "best_for": "Hindi-medium and bilingual schools",
        "accent": "#B45309",
        "palette": {"ink": "#3B2A17", "accent": "#B45309", "surface": "#FDF8F0"},
        "preview": "/templates/vidya.png",
        "bilingual": True,
        "sections": [
            {
                "key": "profile",
                "label": "School identity",
                "fields": [
                    _f("profile.name_hi", "School name (हिंदी)"),
                    _f("profile.name_en", "School name (English)"),
                    _f("profile.tagline_hi", "Tagline (हिंदी)"),
                    _f("profile.tagline_en", "Tagline (English)"),
                    _f("profile.crest", "Crest initials"),
                    _f("profile.address", "Address", "textarea"),
                    _f("profile.phone", "Header phone line"),
                    _f("profile.affiliation", "Affiliation", "textarea"),
                    _f("profile.contact", "Footer contact lines", "list",
                       item_fields=[_f("line", "Line")]),
                ],
                "defaults": {
                    "profile.name_hi": "श्री गुरुकुल विद्या मंदिर",
                    "profile.name_en": "Shri Gurukul Vidya Mandir",
                    "profile.tagline_hi": "वाराणसी · स्थापित 1978",
                    "profile.tagline_en": "Varanasi · Established 1978",
                },
            },
            {
                "key": "languages",
                "label": "Language switch",
                "fields": [
                    _f("site.languages.default", "Default language",
                       help="hi or en — which one a first-time visitor sees."),
                ],
                "defaults": {"site.languages.default": "hi"},
            },
            _MENU,
            _hero_section(
                [
                    _f("hero.badge", "Badge"),
                    _f("hero.heading_hi", "Heading (हिंदी)", "textarea"),
                    _f("hero.heading_en", "Heading (English)", "textarea"),
                    _f("hero.sub_hi", "Sub-heading (हिंदी)", "textarea"),
                    _f("hero.sub_en", "Sub-heading (English)", "textarea"),
                    _f("hero.image", "Background photograph", "image"),
                ],
                {
                    "hero.heading_hi": "अड़तालीस वर्षों से काशी के बच्चों को पढ़ा रहे हैं।",
                    "hero.heading_en": "Teaching the children of Kashi for forty-eight years.",
                },
            ),
            {
                "key": "principal",
                "label": "प्रधानाचार्य / Principal",
                "fields": _PRINCIPAL_FIELDS,
                "defaults": {},
            },
            {
                "key": "fees",
                "label": "शुल्क विवरण / Fee structure",
                "fields": [
                    _f("block.fee_table", "Fee table", "table",
                       columns=["Class", "Monthly fee", "Annual fee"]),
                ],
                "defaults": {"block.fee_table": [
                    ["1 – 5", "₹850", "₹3,500"],
                    ["6 – 8", "₹1,100", "₹4,200"],
                    ["9 – 10", "₹1,450", "₹5,000"],
                    ["11 – 12", "₹1,800", "₹6,500"],
                ]},
            },
            {
                "key": "quick_links",
                "label": "Quick links",
                "fields": [_f("block.quick_links", "Links", "list",
                              item_fields=[_f("title", "Title"), _f("note", "Note"),
                                           _f("href", "Links to")])],
                "defaults": {},
            },
            _STATS,
            _NOTICES,
            _GALLERY,
        ],
    },
    # --------------------------------------------------------------- Boarding
    {
        "key": "boarding",
        "name": "Boarding",
        "description": "Estate photography, house system, and a full day's rhythm — the "
                       "questions a parent sending a child away actually asks.",
        "best_for": "Residential and boarding schools",
        "accent": "#166534",
        "palette": {"ink": "#14211A", "accent": "#166534", "surface": "#F3F6F3"},
        "preview": "/templates/boarding.png",
        "sections": [
            _profile_section(crest=False, defaults={
                "profile.name": "The Ridgewood School",
                "profile.tagline": "Residential · Classes IV–XII",
            }),
            _MENU,
            _hero_section(
                [
                    _f("hero.eyebrow", "Eyebrow"),
                    _f("hero.heading", "Heading", "textarea"),
                    _f("hero.subheading", "Sub-heading", "textarea"),
                    _f("hero.image", "Background photograph", "image"),
                    _f("hero.buttons", "Buttons", "list",
                       item_fields=[_f("label", "Label"), _f("href", "Links to")]),
                ],
                {
                    # Shown on a real school's site (DESIGN_KEYS), so no figures:
                    # acres and a roll count would read as that school's own.
                    "hero.heading": "A school day that runs *from morning to lights-out*.",
                },
            ),
            {
                "key": "pillars",
                "label": "What we do properly",
                "fields": [
                    _f("block.pillars", "Pillars", "list",
                       item_fields=[_f("title", "Title"), _f("body", "Detail", "textarea"),
                                    _f("image", "Photograph", "image")]),
                ],
                "defaults": {},
            },
            {
                "key": "houses",
                "label": "House system",
                "fields": [
                    _f("block.house_image", "House photograph", "image"),
                    _f("block.houses", "Houses", "list",
                       item_fields=[_f("name", "House"), _f("colour", "Colour"),
                                    _f("motto", "Motto")]),
                ],
                "defaults": {},
            },
            {
                "key": "schedule",
                "label": "A day here",
                "fields": [
                    _f("block.daily_schedule", "Schedule", "list",
                       item_fields=[_f("time", "Time"), _f("title", "Activity"),
                                    _f("body", "Detail")]),
                ],
                "defaults": {},
            },
            {
                "key": "principal",
                "label": "From the Head",
                "fields": _PRINCIPAL_FIELDS,
                "defaults": {},
            },
            _STATS,
            _NOTICES,
            {
                "key": "cta",
                "label": "Closing call to action",
                "fields": [
                    _f("block.cta.heading", "Heading"),
                    _f("block.cta.body", "Body", "textarea"),
                    _f("block.cta.button", "Button label"),
                ],
                "defaults": {"block.cta.heading": "Stay a night before you decide."},
            },
        ],
    },
    # ---------------------------------------------------------------- Results
    {
        "key": "results",
        "name": "Results",
        "description": "Leads with toppers, ranks and a full results table, plus a headline "
                       "ticker. For schools that compete on outcomes.",
        "best_for": "Competitive-exam and coaching-integrated schools",
        "accent": "#1D4ED8",
        "palette": {"ink": "#0B1220", "accent": "#1D4ED8", "surface": "#F5F7FB"},
        "preview": "/templates/results.png",
        "sections": [
            _profile_section(crest=False, defaults={
                "profile.name": "Aakash Vidyapeeth",
                "profile.tagline": "School + JEE / NEET preparation",
            }),
            {
                "key": "ticker",
                "label": "Headline ticker",
                "fields": [
                    _f("site.ticker", "Ticker text", "textarea",
                       help="Scrolls across the top of every page. Keep it to one line of "
                            "results or deadlines."),
                ],
                "defaults": {
                    "site.ticker": "JEE Advanced 2026: 41 selections · NEET 2026: 63 selections · "
                                   "Class XII CBSE average 89.4% · Admissions open for Class XI",
                },
            },
            _MENU,
            _hero_section(
                [
                    _f("hero.badge", "Badge"),
                    _f("hero.heading", "Heading", "textarea"),
                    _f("hero.subheading", "Sub-heading", "textarea"),
                    _f("hero.image", "Background photograph", "image"),
                    _f("hero.buttons", "Buttons", "list",
                       item_fields=[_f("label", "Label"), _f("href", "Links to")]),
                ],
                {"hero.heading": "Steady work, *every day*, that shows in results."},
            ),
            {
                "key": "toppers",
                "label": "Toppers",
                "fields": [
                    _f("block.toppers", "Toppers", "list",
                       item_fields=[_f("name", "Name"), _f("rank", "Rank / badge"),
                                    _f("exam", "Exam"), _f("score", "Score"),
                                    _f("image", "Photograph", "image")]),
                ],
                "defaults": {"block.toppers": [
                    {"name": "Aarav Mehta",
                     "rank": "AIR 214",
                     "exam": "JEE Advanced 2026",
                     "score": "98.2%ile"},
                    {"name": "Ishita Rathore",
                     "rank": "AIR 486",
                     "exam": "NEET UG 2026",
                     "score": "692 / 720"},
                    {"name": "Kabir Sethi",
                     "rank": "School 1st",
                     "exam": "CBSE Class XII",
                     "score": "97.8%"},
                ]},
            },
            {
                "key": "results_table",
                "label": "Results table",
                "fields": [
                    _f("block.results_table", "Results", "table",
                       columns=["Year", "Appeared", "Selections", "Average"]),
                ],
                "defaults": {},
            },
            {
                "key": "tracks",
                "label": "Tracks",
                "fields": [
                    _f("academics.heading", "Section heading"),
                    _f("academics.programmes", "Tracks", "list",
                       item_fields=[_f("label", "Classes"), _f("title", "Track"),
                                    _f("body", "Description", "textarea")]),
                ],
                "defaults": {"academics.heading": "Three tracks from Class IX onward"},
            },
            {
                "key": "differentiators",
                "label": "Why not a coaching centre",
                "fields": [
                    _f("block.why_image", "Section photograph", "image"),
                    _f("block.differentiators", "Points", "list",
                       item_fields=[_f("title", "Title"), _f("body", "Detail", "textarea")]),
                ],
                "defaults": {},
            },
            _STATS,
            _NOTICES,
            _GALLERY,
        ],
    },
]

TEMPLATE_KEYS = {t["key"] for t in TEMPLATES}

# The demo copy that may sit under a REAL school's content: invitations and
# button labels that are true of any school. Everything else in a template's
# defaults is a statement of fact about the fictional school it was designed
# for — its address and phone, a CBSE affiliation and UDISE number, its
# principal and her message, a fee table, named toppers, enrolment figures,
# dated notices — and a parent reading a school's own site would take each one
# as that school's. Those are shown only in the template gallery's sample.
DESIGN_KEYS = frozenset({
    "hero.heading", "hero.buttons",
    "block.cta.heading", "block.cta.body", "block.cta.button",
    "site.languages.default",
})


def design_defaults(key: str) -> dict:
    """The part of a template's demo copy safe under a real school's content."""
    return {k: v for k, v in template_defaults(key).items() if k in DESIGN_KEYS}


def template_defaults(key: str) -> dict:
    """Flattened default content for a template — the demo copy from its source
    HTML. Used as the fallback whenever a CMS field is empty, so a freshly
    chosen template renders as a complete site rather than a blank frame."""
    out: dict = {}
    for template in TEMPLATES:
        if template["key"] != key:
            continue
        for section in template["sections"]:
            out.update(section.get("defaults") or {})
    return out


# ---------------------------------------------------------------------------
# The hero, as page data
# ---------------------------------------------------------------------------
# The banner used to be template chrome fed by site-wide "hero.*" content: one
# hero for the whole site, rendered unconditionally, with nothing in the data to
# delete. It is now an ordinary block on the page, so it is per-page, removable
# and swappable like everything else. Templates still draw their own version of
# it — `layout: "banner"` — they just read it from the block instead of owning it.
#
# These helpers are the one place that knows how the old shape maps onto the new
# one. The alembic migration and the render path both go through them, so a
# school's banner cannot mean two different things depending on who is asking.

def hero_content(site_content: dict) -> dict:
    """The "hero.*" half of a site's content, as a hero block's content.

    Keys lose the prefix, and the two places templates disagreed are normalised:
    Results and Early Years call the small line above the headline a *badge*
    while the others call it an *eyebrow*, and a single background photograph
    becomes the first of the block's slides so one field serves every layout.
    Anything else — Vidya's bilingual pair, for one — is carried across verbatim
    rather than dropped, so no template loses a field it renders.
    """
    out: dict = {}
    slides: list[dict] = []
    for key, value in (site_content or {}).items():
        if not key.startswith("hero."):
            continue
        name = key[len("hero."):]
        if name == "badge":
            out.setdefault("eyebrow", value)
        elif name == "image":
            if value:
                slides.insert(0, {"image": value, "caption": ""})
        elif name == "gallery":
            for row in value if isinstance(value, list) else []:
                if isinstance(row, dict):
                    slides.append({"image": row.get("image", ""), "caption": row.get("caption", "")})
        else:
            out[name] = value
    if slides:
        out["slides"] = slides
    return out


def hero_defaults(template_key: str) -> dict:
    """A template's own banner copy, in hero-block shape — the design copy only
    (DESIGN_KEYS), never the sample school's facts.

    Layered *under* a block's content at render time, the same way
    ``template_defaults`` sits under site content: a school that never touched
    its banner keeps seeing the template's design rather than an empty bar.
    """
    return hero_content(design_defaults(template_key))


def summary() -> list[dict]:
    """The gallery listing — no schema, so choosing a template stays a light call."""
    return [
        {
            "key": t["key"], "name": t["name"], "description": t["description"],
            "best_for": t["best_for"], "accent": t["accent"],
            "palette": t["palette"], "preview_image": t["preview"],
            "bilingual": bool(t.get("bilingual")),
            "section_count": len(t["sections"]),
        }
        for t in TEMPLATES
    ]


def detail(key: str) -> dict | None:
    return next((t for t in TEMPLATES if t["key"] == key), None)
