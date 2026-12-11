"""Account layout for the provision node list."""

from app.ui_prefs import clean_provision_cols, merge_ui_prefs


def test_defaults_fill_a_partial_layout():
    cleaned = clean_provision_cols({"widths": {"name": 0.4}})
    assert cleaned["order"] == ["name", "status", "bmc", "os"]
    assert abs(sum(cleaned["widths"].values()) - 1) < 0.001
    assert cleaned["widths"]["name"] > cleaned["widths"]["bmc"]
    assert cleaned["split"] == 0.56


def test_order_keeps_a_permutation_and_appends_the_rest():
    cleaned = clean_provision_cols({"order": ["os", "name", "os", "nope"]})
    assert cleaned["order"] == ["os", "name", "status", "bmc"]


def test_widths_and_split_are_clamped():
    cleaned = clean_provision_cols(
        {"widths": {"name": 9, "status": 0, "bmc": 0.01, "os": 0.5}, "split": 2}
    )
    assert cleaned["widths"]["bmc"] >= 0.07
    assert cleaned["widths"]["name"] <= 0.7
    assert abs(sum(cleaned["widths"].values()) - 1) < 0.001
    assert cleaned["split"] == 0.78


def test_merge_drops_unknown_keys_and_keeps_the_layout():
    merged = merge_ui_prefs({"provision_cols": {"split": 0.4}, "theme": "nope"}, {"hats": 1})
    assert merged == {"provision_cols": clean_provision_cols({"split": 0.4})}
    merged = merge_ui_prefs(merged, {"provision_cols": {"order": ["bmc", "os", "name", "status"]}})
    assert merged["provision_cols"]["order"] == ["bmc", "os", "name", "status"]
    assert "hats" not in merged


def test_bad_payloads_are_rejected():
    try:
        merge_ui_prefs({}, ["nope"])
    except ValueError:
        return
    raise AssertionError("expected ValueError")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(name)
    print("ok")
