"""Bug sheet round 11 (Principal Portal), Hostel.

BUG-133: Give a bed charges the room's standard charge (its Hostel Setup type, or a type picked when the
room's own is not set up) + the mess charge, sends both with their total, and shows them on the resident.
BUG-134: the hostel flow in order: hostels (name, type, warden) with their blocks and floors, rooms on a
block's floors, student hostel registration, bed for a registered student, bills of room + mess lines with
their payment, dues, and transfer charges.
"""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
WEB = ERP / "frontend" / "website"
APP = WEB / "app" / "(principal)" / "app" / "(app)"
SETUP = APP / "setup" / "hostel" / "page.tsx"
ROOMS = APP / "hostel" / "rooms" / "page.tsx"
REGS = APP / "hostel" / "registrations" / "page.tsx"
BILLING = APP / "hostel" / "billing" / "page.tsx"
SIDEBAR = WEB / "portals" / "principal" / "components" / "shell" / "Sidebar.tsx"
API = ERP / "packages" / "shared-api" / "src" / "endpoints.ts"
MIGRATION = ERP / "backend" / "erp-service" / "alembic" / "versions" / "0086_hostel_flow.py"


def _r(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


def _between(src: str, a: str, b: str) -> str:
    return src[src.index(a):src.index(b)]


def test_133_give_a_bed_sends_room_and_mess_with_the_total() -> None:
    a = _between(_r(ROOMS), "function Allocate(", "function ResidentPanel(")
    assert "monthly_fee: total, room_fee: Number(roomAmt) || 0, mess_fee: Number(messAmt) || 0" in a
    # A room whose type Setup does not hold still gets a standard room charge.
    assert 'data-testid="alloc-charge-as"' in a
    # Picked by label: Standard (AC) and Standard (Non-AC) have their own fees (sheet Pushkar BUG-168).
    assert "const typeFee = ownType ?? setup.roomTypes.find((t) => t.label === chargeAs);" in a
    assert 'const roomAmt = roomCharge ?? (typeFee ? String(typeFee.fee) : "");' in a


def test_133_the_resident_shows_the_two_charges() -> None:
    p = _r(ROOMS)[_r(ROOMS).index("function ResidentPanel("):]
    assert '["Room charge", r.room_fee != null ? money(r.room_fee) : "Not recorded apart"]' in p
    assert '["Mess charge", r.mess_fee != null ? money(r.mess_fee) : "Not recorded apart"]' in p


def test_134_hostels_take_name_type_warden_and_their_blocks_and_floors() -> None:
    src = _r(SETUP)
    assert 'useModuleRecords<HostelData>("hostel-hostel")' in src
    m = src[src.index("function HostelModal("):]
    for label in ('label="Hostel Name" req', 'label="Type" req', 'label="Warden Name" req', 'label="Warden Mobile Number" req',
                  'label="Number of Blocks"', 'label={`Block ${i + 1} Name`} req', 'label="Floors" req'):
        assert label in m, label
    assert "if (!isIndianPhone(wardenPhone))" in m
    b = _between(src, "function BlockModal(", "function floorsProblem(")
    assert '<Field label="Hostel"' in b and '<Field label="Number of Floors"' in b
    assert "hostel: hostel || undefined, floors: Number(floors) || undefined" in b


def test_134_a_room_goes_on_one_of_its_blocks_floors() -> None:
    f = _between(_r(ROOMS), "function RoomForm(", "function Allocate(")
    assert "const floorList = floorChoices(blockInfo?.floors ?? 0);" in f
    assert 'data-testid="room-floor"' in f
    assert ": floorProblem ? floorProblem" in f


def test_134_registration_page_is_in_the_menu_and_gives_a_bed() -> None:
    side = _r(SIDEBAR)
    assert '{ href: "/hostel/registrations", label: "Hostel Registration", stage: "Rooms & residents" },' in side
    assert '"/hostel/registrations": "hostel",' in side
    src = _r(REGS)
    assert "api.registerForHostel(" in src and "api.cancelHostelRegistration(" in src
    assert "href={`/hostel/rooms?registration=${g.id}`}" in src
    assert "api.hostelRegistrationCandidates" in src
    rooms = _r(ROOMS)
    assert '<Suspense fallback={null}><RegistrationParam onPick={setRegId} /></Suspense>' in rooms
    assert "preset={forReg?.student_id}" in rooms


def test_134_bills_show_room_plus_mess_and_payment_and_dues() -> None:
    src = _r(BILLING)
    assert "r.lines!.map((l) => `${l.label} ${money(l.amount)}`).join(\" + \")" in src
    assert "payLabel(r.invoice_status)" in src
    assert "<DuesPanel />" in src and "api.hostelDues(view)" in src
    assert '<Link href="/payments/student-fee"' in src and "href={`/fees/invoice/${i.invoice_id}`}" in src
    assert "hostelDues:" in _r(API)


def test_134_transfer_sets_the_new_rooms_charges() -> None:
    p = _r(ROOMS)[_r(ROOMS).index("function ResidentPanel("):]
    assert "room_fee: Number(roomAmt) || 0, mess_fee: Number(messAmt) || 0 });" in p
    assert 'data-testid="shift-charges"' in p


def test_the_migration_is_additive() -> None:
    src = _r(MIGRATION)
    assert 'revision = "0086_hostel_flow"' in src and 'down_revision = "0085_transport_drop_stop"' in src
    up = src[src.index("def upgrade("):src.index("def downgrade(")]
    assert "DROP" not in up.upper().replace("DROP CONSTRAINT IF EXISTS", "")
    assert "ADD COLUMN IF NOT EXISTS room_fee" in src and "CREATE TABLE IF NOT EXISTS hostel_registrations" in src
