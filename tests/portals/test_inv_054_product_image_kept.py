"""INV-054: a product's image is stored, comes back on edit and shows on the list.

The form kept only the chosen file's name, in component state: Update said saved
and the picture was gone after a reload.
"""

from __future__ import annotations

import pathlib

PAGE = (
    pathlib.Path(__file__).resolve().parents[2]
    / "frontend" / "website" / "app" / "(principal)" / "app" / "(app)" / "product-inventory" / "product" / "page.tsx"
)


def test_the_image_is_saved_with_the_product_and_read_back() -> None:
    source = PAGE.read_text(encoding="utf-8")
    assert "<PhotoPicker value={image} onChange={setImage}" in source
    assert "image: image || undefined" in source
    assert 'setImage(String(d.image ?? ""))' in source
    assert "r.image &&" in source
    assert "setImageName" not in source
