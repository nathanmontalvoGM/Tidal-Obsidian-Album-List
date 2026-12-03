"""
Release-day reminders for the albums on the Upcoming page (00 Dashboard/Upcoming).

The GitHub Action runs this every morning after the Tidal sync:
- sends a phone notification through ntfy for every album that comes out today
- deletes an upcoming entry once that album is in your library (you favorited it on Tidal and the sync imported it)

    python _code/upcoming.py              # do it (notifications need NTFY_TOPIC set)
    python _code/upcoming.py --dry-run    # show what it would do
    python _code/upcoming.py --test       # send a test notification

NTFY_TOPIC is your ntfy topic name (a GitHub secret). Without it, reminders are only printed.
"""
import json
import os
import re
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

import requests

from common import VAULT, album_notes, get_field, read_note, unquote

UPCOMING = os.path.join(VAULT, "00 Dashboard", "Upcoming")
TIMEZONE = ZoneInfo("America/Chicago")
DRY_RUN = "--dry-run" in sys.argv
TOPIC = os.environ.get("NTFY_TOPIC", "").strip()


def norm(s):
    """Same rule as _scripts/upcoming.js: ignore case, punctuation and '(Deluxe)'-style suffixes."""
    s = re.sub(r"\s*[(\[][^)\]]*[)\]]", "", str(s or "").lower())
    return re.sub(r"[^a-z0-9]", "", s)


def key(artist, title):
    return norm(artist) + "|" + norm(title)


def notify(title, message, click=None, image=None):
    if not TOPIC or DRY_RUN:
        print(f"   (notification{' skipped: dry run' if DRY_RUN else ' not sent: NTFY_TOPIC is not set'}) {title}: {message}")
        return True
    body = {"topic": TOPIC, "title": title, "message": message, "tags": ["cd"]}
    if click:
        body["click"] = click
    if image:
        body["attach"] = image
    try:
        r = requests.post("https://ntfy.sh/", data=json.dumps(body).encode("utf-8"), timeout=20)
        r.raise_for_status()
        print(f"   Notified: {title}: {message}")
        return True
    except Exception as e:
        print(f"::warning::Notification failed ({e}): {title}: {message}")
        return False


def entries():
    if not os.path.isdir(UPCOMING):
        return
    for name in sorted(os.listdir(UPCOMING)):
        if name.endswith(".md"):
            path = os.path.join(UPCOMING, name)
            text, _ = read_note(path)
            if (get_field(text, "upcoming") or "").lower() == "true":
                yield path, text


def main():
    if "--test" in sys.argv:
        sys.exit(0 if notify("Test from your music library", "Release-day reminders are working.") else 1)
    today = datetime.now(TIMEZONE).date().isoformat()
    library = {key(unquote(get_field(t, "artist")),
                   unquote(get_field(t, "title")) or re.sub(r"\s\(\d{4}\)$", "", os.path.splitext(os.path.basename(p))[0]))
               for p, t, _ in album_notes()}
    print(f"Upcoming releases ({today}):")
    out_today = removed = failed = 0
    for path, text in entries():
        artist, title = unquote(get_field(text, "artist")), unquote(get_field(text, "title"))
        date = (get_field(text, "release_date") or "").strip().strip('"')[:10]
        label = f"{artist} - {title}"
        if key(artist, title) in library:
            removed += 1
            print(f"   In your library now, removing: {label}")
            if not DRY_RUN:
                os.remove(path)
        elif date == today:
            out_today += 1
            aoty = unquote(get_field(text, "aoty")) or None
            cover = unquote(get_field(text, "cover_url")) or None
            ok = notify("Out today", f"{artist} — {title}",
                        click=aoty or f"https://tidal.com/search?q={requests.utils.quote(artist + ' ' + title)}", image=cover)
            failed += not ok
        else:
            print(f"   {date or 'TBA'}: {label}")
    print(f"Out today: {out_today}   Removed (now in library): {removed}")
    if failed:
        sys.exit(1)  # a failed run makes GitHub email you, so a missed reminder doesn't go unnoticed


if __name__ == "__main__":
    main()
