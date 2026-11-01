"""Static catalogue of operating-system families and built-in versions.

The slugs here match the icon families in `frontend/src/components/OsIcon.tsx`.
Version lists are intentionally easy to edit; org-specific versions are stored
in the `OperatingSystemVersion` model instead.
"""

import re

OS_FAMILIES = [
    {"slug": "windows", "label": "Windows", "group": "Desktop"},
    {"slug": "apple", "label": "macOS", "group": "Desktop"},
    {"slug": "android", "label": "Android", "group": "Mobile"},
    {"slug": "chromeos", "label": "ChromeOS", "group": "Desktop"},
    {"slug": "ubuntu", "label": "Ubuntu", "group": "Linux"},
    {"slug": "debian", "label": "Debian", "group": "Linux"},
    {"slug": "fedora", "label": "Fedora", "group": "Linux"},
    {"slug": "redhat", "label": "Red Hat", "group": "Linux"},
    {"slug": "centos", "label": "CentOS", "group": "Linux"},
    {"slug": "rocky", "label": "Rocky Linux", "group": "Linux"},
    {"slug": "alma", "label": "AlmaLinux", "group": "Linux"},
    {"slug": "arch", "label": "Arch Linux", "group": "Linux"},
    {"slug": "manjaro", "label": "Manjaro", "group": "Linux"},
    {"slug": "opensuse", "label": "openSUSE", "group": "Linux"},
    {"slug": "alpine", "label": "Alpine Linux", "group": "Linux"},
    {"slug": "mint", "label": "Linux Mint", "group": "Linux"},
    {"slug": "kali", "label": "Kali Linux", "group": "Linux"},
    {"slug": "gentoo", "label": "Gentoo", "group": "Linux"},
    {"slug": "linux", "label": "Linux (other)", "group": "Linux"},
    {"slug": "proxmox", "label": "Proxmox VE", "group": "Virtualization"},
    {"slug": "truenas", "label": "TrueNAS", "group": "Storage"},
    {"slug": "unraid", "label": "Unraid", "group": "Storage"},
]

FAMILY_LABELS = {f["slug"]: f["label"] for f in OS_FAMILIES}

# Ordered: specific distros must win over the generic "linux" pattern.
_FAMILY_PATTERNS = [
    ("windows", re.compile(r"windows|win\s?(10|11|7|8|server)|\bwin\d\b", re.I)),
    ("apple", re.compile(r"mac\s?os|macos|os\s?x|darwin|apple|ios|iphone|ipad|ipados", re.I)),
    ("android", re.compile(r"android", re.I)),
    ("chromeos", re.compile(r"chrome\s?os|chromebook", re.I)),
    ("unraid", re.compile(r"unraid", re.I)),
    ("proxmox", re.compile(r"proxmox", re.I)),
    ("truenas", re.compile(r"true\s?nas", re.I)),
    ("ubuntu", re.compile(r"ubuntu", re.I)),
    ("debian", re.compile(r"debian", re.I)),
    ("fedora", re.compile(r"fedora", re.I)),
    ("redhat", re.compile(r"red\s?hat|\brhel\b", re.I)),
    ("centos", re.compile(r"centos", re.I)),
    ("rocky", re.compile(r"rocky", re.I)),
    ("alma", re.compile(r"alma\s?linux|almalinux", re.I)),
    ("manjaro", re.compile(r"manjaro", re.I)),
    ("arch", re.compile(r"arch\s?linux|\barch\b", re.I)),
    ("opensuse", re.compile(r"open\s?suse|\bsuse\b|\bsles\b", re.I)),
    ("alpine", re.compile(r"alpine", re.I)),
    ("mint", re.compile(r"mint", re.I)),
    ("kali", re.compile(r"kali", re.I)),
    ("gentoo", re.compile(r"gentoo", re.I)),
    ("linux", re.compile(r"linux|\bbsd\b|freebsd|solaris|unix", re.I)),
]

# Prefixes stripped to turn a full OS string into its version part.
_STRIP_ALIASES = {
    "windows": ["windows"],
    "apple": ["macos", "mac os x", "mac os", "os x", "osx", "darwin", "apple", "ios", "ipados"],
    "android": ["android"],
    "chromeos": ["chromeos", "chrome os", "chromebook"],
    "unraid": ["unraid os", "unraid"],
    "proxmox": ["proxmox ve", "proxmox"],
    "truenas": ["truenas scale", "truenas"],
    "ubuntu": ["ubuntu"],
    "debian": ["debian gnu/linux", "debian"],
    "fedora": ["fedora"],
    "redhat": ["red hat enterprise linux", "red hat", "redhat", "rhel"],
    "centos": ["centos linux", "centos stream", "centos"],
    "rocky": ["rocky linux", "rocky"],
    "alma": ["almalinux", "alma linux", "alma"],
    "manjaro": ["manjaro linux", "manjaro"],
    "arch": ["arch linux", "arch"],
    "opensuse": ["opensuse leap", "opensuse tumbleweed", "opensuse", "suse", "sles"],
    "alpine": ["alpine linux", "alpine"],
    "mint": ["linux mint", "mint"],
    "kali": ["kali linux", "kali"],
    "gentoo": ["gentoo linux", "gentoo"],
    "linux": ["linux"],
}

SEED_VERSIONS = {
    "windows": ["11", "10", "Server 2025", "Server 2022", "Server 2019", "Server 2016"],
    "apple": ["26", "15", "14", "13", "12"],
    "android": ["16", "15", "14", "13", "12"],
    "chromeos": [],
    "ubuntu": ["26.04 LTS", "24.04 LTS", "22.04 LTS", "20.04 LTS", "24.10"],
    "debian": ["13", "12", "11"],
    "fedora": ["42", "41", "40", "39"],
    "redhat": ["10", "9", "8"],
    "centos": ["Stream 10", "Stream 9", "8"],
    "rocky": ["10", "9", "8"],
    "alma": ["10", "9", "8"],
    "manjaro": ["25", "24", "23"],
    "arch": ["Rolling"],
    "opensuse": ["Leap 16.0", "Leap 15.6", "Leap 15.5", "Tumbleweed"],
    "alpine": ["3.22", "3.21", "3.20", "3.19"],
    "mint": ["22", "21.3", "21.2"],
    "kali": ["2025.2", "2025.1", "2024.4"],
    "gentoo": ["Rolling"],
    "linux": [],
    "proxmox": ["9", "8", "7"],
    "truenas": ["SCALE 25.04", "SCALE 24.10", "SCALE 24.04"],
    "unraid": ["7.1", "7.0", "6.12"],
}


def detect_family(value: str) -> str:
    text = (value or "").strip()
    if not text:
        return ""
    for slug, pattern in _FAMILY_PATTERNS:
        if pattern.search(text):
            return slug
    return ""


def resolve_family(value: str) -> str:
    """Resolve a slug, label, or free-text OS name to a family slug."""
    text = (value or "").strip()
    if not text:
        return ""
    slug = text.lower()
    if slug in FAMILY_LABELS:
        return slug
    for f in OS_FAMILIES:
        if slug == f["label"].lower():
            return f["slug"]
    return detect_family(text)


def parse_os(value: str) -> tuple[str, str]:
    """Split a free-text OS string into (family slug, version text)."""
    text = (value or "").strip()
    family = detect_family(text)
    if not family:
        return "", ""

    remainder = text
    low = text.lower()
    aliases = sorted(_STRIP_ALIASES.get(family, []), key=len, reverse=True)
    for alias in aliases:
        if low.startswith(alias):
            remainder = text[len(alias):]
            break
    else:
        for alias in aliases:
            idx = low.find(alias)
            if idx != -1:
                remainder = text[:idx] + text[idx + len(alias):]
                break

    remainder = re.sub(r"^\s*[:\-–—/]*\s*", "", remainder)
    remainder = re.sub(r"^(microsoft|google|apple)\s+", "", remainder, flags=re.I)
    remainder = re.sub(r"^(gnu/linux|linux)\b\s*", "", remainder, flags=re.I)
    remainder = re.sub(r"\s+", " ", remainder).strip(" -–—:/")
    return family, remainder


def compose_os(family: str, version: str) -> str:
    label = FAMILY_LABELS.get(family, family)
    return f"{label} {version or ''}".strip()


def ensure_system_os_versions():
    """Idempotently create the built-in version rows (organization = null)."""
    from apps.assets.models import OperatingSystemVersion

    for family, versions in SEED_VERSIONS.items():
        for index, version in enumerate(versions):
            OperatingSystemVersion.objects.get_or_create(
                organization=None,
                family=family,
                version=version,
                defaults={"is_system": True, "sort_order": index},
            )
