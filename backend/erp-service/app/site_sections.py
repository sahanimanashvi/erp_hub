"""The section palette — the blocks a principal can drop onto a page.

A template decides how a school's site *looks*; sections decide what is *on* a
given page and in what order. Both are needed: a fixed template alone means every
school's About page has the same shape, and free-form sections alone means every
school has to design a site from nothing.

**How this relates to templates.** A section carries content and a type, never
markup. Each template styles every section type in its own idiom — a
``notice_board`` is pinned paper slips in Vidya and a dated list in Modern — so
reordering sections or switching template never invalidates the other choice.

**Why the home page still has a template layout.** A page with no sections falls
back to the template's designed home. That layout is the reason a school picked
the template, and making them rebuild it block by block before their site looks
like the preview would be a bad trade. The builder can materialise it into real
sections when they want to start rearranging (see ``default_sections``).
"""

from __future__ import annotations

from typing import Any


def _f(key: str, label: str, type_: str = "text", **kw: Any) -> dict:
    return {"key": key, "label": label, "type": type_, **kw}


# ---------------------------------------------------------------------------
# The palette.
#
# ``key``      stable identifier stored on the page; renaming one orphans every
#              section already using it, so these are append-only in practice.
# ``fields``   what the editor renders for an instance of this section.
# ``defaults`` a new section drops onto the page already showing something —
#              an empty block a principal has to fill before they can tell what
#              it is defeats the point of dragging it in to see.
# ``slot``     optional. A section that occupies a named, single-occupancy
#              position on the page. At most one block of a given slot may exist
#              per page and it is pinned to the top of the list — "two heroes"
#              and "a hero halfway down the page" are the same kind of wrong,
#              and both are cheaper to prevent than to explain. Enforced in the
#              route (see ``_clean_sections``), because the palette and the
#              canvas can both be bypassed by an older page or a direct call.
# ``presets``  optional. Variants of one block offered as separate cards in the
#              palette. They all insert the *same* type, differing only in their
#              starting content — so switching between them later is a field
#              change that keeps the writing, not a delete and a rebuild.
# ---------------------------------------------------------------------------
SECTIONS: list[dict] = [
    {
        "key": "hero",
        "name": "Hero",
        "description": "The banner at the top of the page — headline, photographs "
                       "and the two things you most want a parent to click.",
        "icon": "hero",
        "group": "Hero",
        # One per page, always first. See the note on ``slot`` above.
        "slot": "hero",
        "fields": [
            _f("layout", "Style", "select",
               options=[
                   {"value": "banner", "label": "Banner — your template's own design"},
                   {"value": "carousel", "label": "Carousel — photographs behind the words"},
                   {"value": "split", "label": "Split — words beside the photographs"},
               ],
               help="Changing this keeps everything you have written."),
            _f("eyebrow", "Eyebrow", help="The small line above the headline."),
            _f("heading", "Headline", "textarea",
               help="Wrap a phrase in *asterisks* to set it in the accent colour."),
            _f("subheading", "Sub-heading", "textarea"),
            _f("slides", "Photographs", "list",
               help="Two or more will rotate. One is shown as a still.",
               item_fields=[_f("image", "Photograph", "image"), _f("caption", "Caption")]),
            _f("autoplay_seconds", "Seconds per photograph",
               help="Blank or 0 stops the rotation."),
            _f("buttons", "Buttons", "list",
               item_fields=[_f("label", "Label"), _f("href", "Links to")]),
        ],
        "defaults": {
            # The template's own banner, because that is what a page looked like
            # before this block existed — adding one should change what you can
            # *do* with the banner, not what it looks like.
            "layout": "banner",
            "eyebrow": "Admissions open",
            "heading": "A school that takes the *first five years* seriously.",
            "subheading": "One line about your school, in your own words.",
            "slides": [
                {"image": "", "caption": "The quadrangle at morning assembly"},
                {"image": "", "caption": "Class VI in the science block"},
                {"image": "", "caption": "Sports day, the long jump"},
            ],
            "autoplay_seconds": "6",
            "buttons": [
                {"label": "Book a campus visit", "href": "/admissions"},
                {"label": "See every result", "href": "/academics"},
            ],
        },
        # Two cards in the palette, one block type underneath.
        "presets": [
            {
                "key": "banner",
                "name": "Hero — banner",
                "description": "Your template's own banner design, now editable "
                               "and removable like any other block.",
                "defaults": {"layout": "banner"},
            },
            {
                "key": "carousel",
                "name": "Hero — carousel",
                "description": "A full-bleed banner whose photographs rotate behind "
                               "the headline.",
                "defaults": {"layout": "carousel"},
            },
            {
                "key": "split",
                "name": "Hero — split",
                "description": "Headline and buttons on one side, the rotating "
                               "photograph on the other.",
                "defaults": {"layout": "split"},
            },
        ],
    },
    {
        "key": "rich_text",
        "name": "Text",
        "description": "A heading and paragraphs. The workhorse for About, "
                       "Admissions and policy pages.",
        "icon": "text",
        "group": "Basics",
        "fields": [
            _f("heading", "Heading"),
            _f("body", "Body", "textarea", help="Leave a blank line between paragraphs."),
        ],
        "defaults": {
            "heading": "About our school",
            "body": "Write a paragraph or two here.\n\nLeave a blank line to start "
                    "a new paragraph.",
        },
    },
    {
        "key": "carousel",
        "name": "Carousel",
        "description": "A rotating band of photographs with captions.",
        "icon": "carousel",
        "group": "Media",
        "fields": [
            _f("heading", "Heading"),
            _f("autoplay_seconds", "Seconds per slide",
               help="0 to require a click. Anything under 4 is hard to read."),
            _f("slides", "Slides", "list",
               item_fields=[_f("image", "Photograph", "image"), _f("caption", "Caption"),
                            _f("href", "Links to")]),
        ],
        "defaults": {
            "heading": "Life at our school",
            "autoplay_seconds": "6",
            "slides": [
                {"caption": "Morning assembly"},
                {"caption": "Science laboratory"},
                {"caption": "Sports day"},
            ],
        },
    },
    {
        "key": "notice_board",
        "name": "Notice board",
        "description": "Dated circulars and announcements, newest first.",
        "icon": "notice",
        "group": "School",
        "fields": [
            _f("heading", "Heading"),
            _f("notices", "Notices", "list",
               item_fields=[_f("day", "Day"), _f("month", "Month"),
                            _f("title", "Title"), _f("body", "Detail", "textarea"),
                            _f("tag", "Audience")]),
        ],
        "defaults": {
            "heading": "Notices",
            "notices": [
                # Labelled placeholders, not a sample school's dated notices: a
                # default that reads as fact gets published as the school's own.
                {"day": "DD", "month": "Mon", "title": "Notice title",
                 "body": "What families need to know, and by when.", "tag": "Audience"},
            ],
        },
    },
    {
        "key": "table",
        "name": "Table",
        "description": "A grid — fee structure, exam timetable, bus routes, "
                       "results by year.",
        "icon": "table",
        "group": "Basics",
        "fields": [
            _f("heading", "Heading"),
            _f("columns", "Column headings", "list", item_fields=[_f("label", "Heading")]),
            _f("rows", "Rows", "table"),
        ],
        "defaults": {
            "heading": "Fee structure",
            "columns": [{"label": "Class"}, {"label": "Monthly"}, {"label": "Annual"}],
            "rows": [["Classes", "Amount", "Amount"]],
        },
    },
    {
        "key": "stats",
        "name": "Key figures",
        "description": "A band of numbers — founded, students, pass rate, ratio.",
        "icon": "stats",
        "group": "School",
        "fields": [
            _f("figures", "Figures", "list",
               item_fields=[_f("figure", "Figure"), _f("caption", "Caption")]),
        ],
        "defaults": {
            "figures": [
                {"figure": "Year", "caption": "Founded"},
                {"figure": "Number", "caption": "Students"},
                {"figure": "Ratio", "caption": "Teacher ratio"},
                {"figure": "Percent", "caption": "Pass rate"},
            ],
        },
    },
    {
        "key": "cards",
        "name": "Cards",
        "description": "Three or four side-by-side blocks — streams, programmes, "
                       "facilities.",
        "icon": "cards",
        "group": "Basics",
        "fields": [
            _f("heading", "Heading"),
            _f("cards", "Cards", "list",
               item_fields=[_f("label", "Eyebrow"), _f("title", "Title"),
                            _f("body", "Description", "textarea"),
                            _f("image", "Photograph", "image")]),
        ],
        "defaults": {
            "heading": "What we offer",
            "cards": [
                {"label": "Classes XI–XII", "title": "Science",
                 "body": "PCM and PCB pathways."},
                {"label": "Classes XI–XII", "title": "Commerce",
                 "body": "Accountancy-led, with applied economics."},
                {"label": "Classes XI–XII", "title": "Humanities",
                 "body": "Our oldest stream."},
            ],
        },
    },
    {
        "key": "gallery",
        "name": "Photo gallery",
        "description": "A grid of campus photographs.",
        "icon": "gallery",
        "group": "Media",
        "fields": [
            _f("heading", "Heading"),
            _f("photos", "Photographs", "list",
               item_fields=[_f("image", "Photograph", "image"), _f("caption", "Caption")]),
        ],
        "defaults": {
            "heading": "Our campus",
            "photos": [
                {"caption": "Library"}, {"caption": "Laboratory"},
                {"caption": "Playing field"}, {"caption": "Auditorium"},
            ],
        },
    },
    {
        "key": "faq",
        "name": "Questions & answers",
        "description": "Expandable questions. Answers the admissions office "
                       "repeats on the phone all day.",
        "icon": "faq",
        "group": "School",
        "fields": [
            _f("heading", "Heading"),
            _f("items", "Questions", "list",
               item_fields=[_f("question", "Question"), _f("answer", "Answer", "textarea")]),
        ],
        "defaults": {
            "heading": "Common questions",
            "items": [
                {"question": "When do admissions open?",
                 "answer": "Your answer, as the office would give it."},
                {"question": "Do you provide transport?",
                 "answer": "Your answer, as the office would give it."},
            ],
        },
    },
    {
        "key": "cta",
        "name": "Call to action",
        "description": "A closing band with one button. Book a visit, apply, "
                       "download the prospectus.",
        "icon": "cta",
        "group": "Basics",
        "fields": [
            _f("heading", "Heading"),
            _f("body", "Body", "textarea"),
            _f("button_label", "Button label"),
            _f("button_href", "Button links to"),
        ],
        "defaults": {
            "heading": "Come and see the school",
            "body": "Visit on any working morning — no appointment theatre, just the "
                    "school as it is.",
            "button_label": "Book a visit",
            "button_href": "#",
        },
    },
    {
        "key": "video",
        "name": "Video",
        "description": "An embedded campus tour or event recording.",
        "icon": "video",
        "group": "Media",
        "fields": [
            _f("heading", "Heading"),
            _f("url", "Video link", help="A YouTube or Vimeo link."),
            _f("caption", "Caption"),
        ],
        "defaults": {"heading": "Campus tour", "url": "", "caption": ""},
    },
    {
        "key": "popup",
        "name": "Pop-up notice",
        "description": "A dismissible message over the page — admission deadlines, "
                       "holiday closures, result announcements.",
        "icon": "popup",
        "group": "School",
        # A pop-up is an interruption, so its settings are about restraint: when
        # it appears, and the fact that dismissing it sticks.
        "fields": [
            _f("heading", "Heading"),
            _f("body", "Message", "textarea"),
            _f("button_label", "Button label"),
            _f("button_href", "Button links to"),
            _f("delay_seconds", "Show after (seconds)",
               help="0 shows it immediately. A couple of seconds is less jarring."),
        ],
        "defaults": {
            "heading": "Admissions open",
            "body": "Add the dates and how to apply.",
            "button_label": "Apply now",
            "button_href": "#",
            "delay_seconds": "2",
        },
    },
    {
        "key": "map",
        "name": "Location map",
        "description": "A Google map of where the school is, with a button that "
                       "opens directions on the visitor's phone.",
        "icon": "map",
        "group": "School",
        "fields": [
            _f("heading", "Heading"),
            _f("query", "Address or map link", "textarea",
               help="The school's address. A Google Maps link, or the embed code "
                    "copied from Google, works too — paste whichever you have."),
            _f("label", "Caption under the map",
               help="Landmark or directions in words. Blank hides it."),
            _f("zoom", "Zoom",
               help="1 is the whole world, 20 is a single building. Blank lets "
                    "Google choose."),
            _f("directions", "Directions button",
               help="Blank hides the button."),
        ],
        "defaults": {
            "heading": "Find us",
            "query": "",
            "label": "",
            "zoom": "16",
            "directions": "Get directions",
        },
    },
    {
        "key": "contact",
        "name": "Contact & enquiry",
        "description": "Address, phone, and a form that lands in your admissions "
                       "pipeline.",
        "icon": "contact",
        "group": "School",
        "fields": [
            _f("heading", "Heading"),
            _f("address", "Address", "textarea"),
            _f("phone", "Phone"),
            _f("email", "Email"),
            _f("show_form", "Show enquiry form", help="yes or no."),
        ],
        "defaults": {
            "heading": "Contact us",
            "address": "",
            "phone": "",
            "email": "",
            "show_form": "yes",
        },
    },
]

SECTION_KEYS = {s["key"] for s in SECTIONS}

# type -> slot, for the single-occupancy rule. Only slotted types appear.
SECTION_SLOTS: dict[str, str] = {
    s["key"]: s["slot"] for s in SECTIONS if s.get("slot")
}


def section_defaults(key: str) -> dict:
    for s in SECTIONS:
        if s["key"] == key:
            return dict(s.get("defaults") or {})
    return {}


def catalogue() -> list[dict]:
    """The palette, grouped for the builder's sidebar."""
    return SECTIONS
