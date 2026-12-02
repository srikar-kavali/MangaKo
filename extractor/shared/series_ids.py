"""Stable MangaKo IDs for Asura titles whose public URL slugs change.

Store and query chapters using the original catalog/database ID. A public URL
rename should not trigger re-scraping chapters stored under that ID.
"""

ASURA_SERIES_ID_ALIASES = {
    "regressing-as-the-reincarnated-bastard-of-the-sword-clan":
        "regressing-as-the-reincarnated-bastard-of-the-swor",
}


def canonical_asura_series_id(slug):
    return ASURA_SERIES_ID_ALIASES.get(slug, slug)
