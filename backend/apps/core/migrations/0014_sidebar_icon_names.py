"""Normalize stored sidebar icons from emoji to lucide icon names.

The sidebar admin previously stored emoji (the ICON_CHOICES vocabulary in the
frontend). The UI now renders monochrome lucide SVGs keyed by icon name, so
seeded/picked emoji are converted to their name equivalents. Unknown/custom
values are left untouched — the frontend renders those as text.
"""

from django.db import migrations

# Palette emoji (without variation selectors) → lucide icon name.
EMOJI_TO_NAME = {
    "🖥": "monitor",
    "👤": "user",
    "📄": "file-text",
    "🌐": "globe",
    "🔒": "lock",
    "📍": "map-pin",
    "🔑": "key-round",
    "🧩": "puzzle",
    "📦": "package",
    "📑": "scroll-text",
    "🪙": "coins",
    "🏢": "building-2",
    "⚙": "settings",
    "🛠": "wrench",
    "📋": "clipboard-list",
    "✅": "circle-check",
    "🎫": "ticket",
    "📞": "phone",
    "✉": "mail",
    "💰": "banknote",
    "📊": "chart-bar",
    "🔐": "shield-check",
    "🗂": "folder-open",
    "🏷": "tag",
    "⏰": "clock",
    "🚀": "rocket",
}

NAME_TO_EMOJI = {name: emoji for emoji, name in EMOJI_TO_NAME.items()}


def _convert(value: str, table: dict) -> str:
    # "⚙️"/"✉️" may be stored with a trailing variation selector (U+FE0F).
    return table.get(value.rstrip("\ufe0f"), value)


def emoji_to_names(apps, schema_editor):
    SidebarItem = apps.get_model("core", "SidebarItem")
    for item in SidebarItem.objects.all():
        new_icon = _convert(item.icon, EMOJI_TO_NAME)
        if new_icon != item.icon:
            item.icon = new_icon
            item.save(update_fields=["icon"])


def names_to_emoji(apps, schema_editor):
    SidebarItem = apps.get_model("core", "SidebarItem")
    for item in SidebarItem.objects.all():
        new_icon = NAME_TO_EMOJI.get(item.icon, item.icon)
        if new_icon != item.icon:
            item.icon = new_icon
            item.save(update_fields=["icon"])


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0013_hide_placeholder_sidebar_items"),
    ]

    operations = [
        migrations.RunPython(emoji_to_names, names_to_emoji),
    ]
