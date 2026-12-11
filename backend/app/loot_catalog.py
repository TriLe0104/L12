"""Cosmetic catalog for Mona's closet.

Ids, tiers, and slots must match `frontend/lib/cosmetics.ts`. The server owns
the roll and the trade. The browser only draws them.
"""

from __future__ import annotations

TIERS: tuple[str, ...] = ("common", "uncommon", "rare", "legendary", "limited")
SLOTS: tuple[str, ...] = ("head", "face", "neck")
THEMES: tuple[str, ...] = ("meow", "scc", "christmas")

# Next tier a 3-for-1 trade can reach. Limited has nowhere to go.
NEXT_TIER: dict[str, str] = {
    "common": "uncommon",
    "uncommon": "rare",
    "rare": "legendary",
    "legendary": "limited",
}

# Chest weights. They sum to 100.
TIER_WEIGHTS: tuple[tuple[str, int], ...] = (
    ("common", 55),
    ("uncommon", 25),
    ("rare", 12),
    ("legendary", 6),
    ("limited", 2),
)

CHEST_COST = 100

# id, display name, tier, slot
_ROWS: tuple[tuple[str, str, str, str], ...] = (
    ("party", "Party hat", "common", "head"),
    ("beanie", "Beanie", "common", "head"),
    ("ballcap", "Ball cap", "common", "head"),
    ("beret", "Beret", "common", "head"),
    ("bucket", "Bucket hat", "common", "head"),
    ("propeller", "Propeller beanie", "common", "head"),
    ("bandana", "Bandana", "common", "head"),
    ("fez", "Fez", "common", "head"),
    ("headband", "Headband", "common", "head"),
    ("sunhat", "Sun hat", "common", "head"),
    ("rounds", "Round glasses", "common", "face"),
    ("brows", "Brow glasses", "common", "face"),
    ("eyepatch", "Eyepatch", "common", "face"),
    ("blush", "Blush", "common", "face"),
    ("collar", "Red collar", "common", "neck"),
    ("bellcollar", "Bell collar", "common", "neck"),
    ("bowtie", "Bow tie", "common", "neck"),
    ("ribbon", "Ribbon", "common", "neck"),
    ("tophat", "Top hat", "uncommon", "head"),
    ("cowboy", "Cowboy hat", "uncommon", "head"),
    ("bowler", "Bowler", "uncommon", "head"),
    ("newsboy", "Newsboy cap", "uncommon", "head"),
    ("witch", "Witch hat", "uncommon", "head"),
    ("paper-crown", "Paper crown", "uncommon", "head"),
    ("jester", "Jester hat", "uncommon", "head"),
    ("chef", "Chef hat", "uncommon", "head"),
    ("deerstalker", "Deerstalker", "uncommon", "head"),
    ("fedora", "Fedora", "uncommon", "head"),
    ("shades", "Shades", "uncommon", "face"),
    ("monocle", "Monocle", "uncommon", "face"),
    ("hearts", "Heart glasses", "uncommon", "face"),
    ("goggles", "Goggles", "uncommon", "face"),
    ("scarf", "Scarf", "uncommon", "neck"),
    ("pearls", "Pearls", "uncommon", "neck"),
    ("blacktie", "Black bow tie", "uncommon", "neck"),
    ("lei", "Lei", "uncommon", "neck"),
    ("elf", "Elf hat", "rare", "head"),
    ("santa", "Santa hat", "rare", "head"),
    ("wizard", "Wizard hat", "rare", "head"),
    ("tricorne", "Tricorne", "rare", "head"),
    ("gold-crown", "Gold crown", "rare", "head"),
    ("viking", "Viking helm", "rare", "head"),
    ("ushanka", "Ushanka", "rare", "head"),
    ("mortarboard", "Mortarboard", "rare", "head"),
    ("starshades", "Star shades", "rare", "face"),
    ("visor", "Cyber visor", "rare", "face"),
    ("blooms", "Flower glasses", "rare", "face"),
    ("domino", "Domino mask", "rare", "face"),
    ("medal", "Medal", "rare", "neck"),
    ("chain", "Gold chain", "rare", "neck"),
    ("spikes", "Spiked collar", "rare", "neck"),
    ("halo", "Halo", "legendary", "head"),
    ("dragon", "Dragon helm", "legendary", "head"),
    ("phoenix", "Phoenix crest", "legendary", "head"),
    ("voidhood", "Void hood", "legendary", "head"),
    ("catears", "Cat ears", "legendary", "head"),
    ("antlers", "Antlers", "legendary", "head"),
    ("goldmono", "Gold monocle", "legendary", "face"),
    ("lorgnette", "Lorgnette", "legendary", "face"),
    ("cape", "Capelet", "legendary", "neck"),
    ("amulet", "Amulet", "legendary", "neck"),
    ("nova", "Nova crown", "limited", "head"),
    ("laurel", "Firmus laurel", "limited", "head"),
    ("monastar", "Mona star", "limited", "head"),
    ("comet", "Comet crown", "limited", "head"),
    ("eclipse", "Eclipse visor", "limited", "face"),
    ("starburn", "Star burn", "limited", "face"),
    ("royal", "Royal cape", "limited", "neck"),
    ("signet", "Signet choker", "limited", "neck"),
)

CATALOG: tuple[dict[str, str], ...] = tuple(
    {"id": item_id, "name": name, "tier": tier, "slot": slot} for item_id, name, tier, slot in _ROWS
)
BY_ID: dict[str, dict[str, str]] = {item["id"]: item for item in CATALOG}


def items_in_tier(tier: str) -> list[dict[str, str]]:
    return [item for item in CATALOG if item["tier"] == tier]
