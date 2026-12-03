"""TRN-030: Manage Transport Route does not offer a vehicle that is switched off."""

from __future__ import annotations

import pathlib

ERP = pathlib.Path(__file__).resolve().parents[2]
PAGE = ERP / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "transport" / "route" / "page.tsx"


def test_the_picker_leaves_out_disabled_vehicles() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "vehicles.rows.filter((v) => v.data.enabled !== false)" in source


def test_a_route_being_edited_keeps_the_vehicle_it_already_has() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "f.vehicle && !enabledVehicleNumbers.includes(f.vehicle) ? [f.vehicle, ...enabledVehicleNumbers]" in source


def test_the_setup_wizard_leaves_them_out_too() -> None:
    stage = ERP / "frontend" / "website" / "portals" / "principal" / "components" / "transport-setup" / "RoutesStage.tsx"
    assert "v.data.enabled !== false || String(v.data.number) === f.vehicle" in stage.read_text(encoding="utf-8")
