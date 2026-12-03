// Upcoming releases: albums you're waiting for, kept as small notes in 00 Dashboard/Upcoming.
// 00 Dashboard/Upcoming.md is just:  await dv.view("_scripts/upcoming");
//
// Add one by pasting its Album of the Year link: the artist, title, date and cover are looked up on
// MusicBrainz (AOTY blocks automated reading). Anything not found there you type in.
// The GitHub Action's morning run (_code/upcoming.py) sends a phone notification on release day, and
// removes an entry once the album is in your library (favorite it on Tidal; the sync imports it).

const FOLDER = "00 Dashboard/Upcoming";
const MB = "https://musicbrainz.org/ws/2/release-group/";

// ── Dates (all in this device's local time) ──
const pad = n => String(n).padStart(2, "0");
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const isoOf = v => !v ? "" : v.toISODate ? v.toISODate() : ((/^\d{4}-\d{2}-\d{2}/.exec(String(v)) || [""])[0]);
const daysUntil = iso => Math.round((Date.parse(iso + "T00:00:00") - Date.parse(todayISO() + "T00:00:00")) / 86400000);
function niceDate(iso) {
    const d = new Date(iso + "T00:00:00");
    const opts = { weekday: "short", month: "short", day: "numeric" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString(undefined, opts);
}
function whenText(iso) {
    if (!iso) return "Date TBA";
    const n = daysUntil(iso);
    if (n === 0) return "Out today";
    if (n === 1) return `Tomorrow · ${niceDate(iso)}`;
    if (n > 1 && n < 7) return `In ${n} days · ${niceDate(iso)}`;
    if (n > 1) return niceDate(iso);
    return `Out since ${niceDate(iso)}`;
}

// ── Matching an upcoming entry to an album already in the library (same rule as upcoming.py) ──
const norm = s => String(s || "").toLowerCase().replace(/\s*[([][^)\]]*[)\]]/g, "").replace(/[^a-z0-9]/g, "");
const keyOf = (artist, title) => norm(artist) + "|" + norm(title);
const libraryKeys = () => new Set(dv.pages().where(p => p.tidal_id).array()
    .map(p => keyOf(p.artist, p.title || p.file.name.replace(/\s\(\d{4}\)$/, ""))));

function upcoming() {
    const lib = libraryKeys();
    return dv.pages(`"${FOLDER}"`).where(p => p.upcoming).array()
        .map(p => ({ page: p, artist: String(p.artist || ""), title: String(p.title || p.file.name), date: isoOf(p.release_date),
                     aoty: p.aoty ? String(p.aoty) : "", cover: p.cover_url ? String(p.cover_url) : "" }))
        .filter(u => !lib.has(keyOf(u.artist, u.title))); // already in your library: the morning run deletes the note
}

// ── MusicBrainz lookups ──
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lucene = s => String(s).replace(/["\\]/g, "\\$&");
let lastMb = 0;
async function mbSearch(artist, title) {
    const wait = 1100 - (Date.now() - lastMb);   // MusicBrainz allows about one request a second
    if (wait > 0) await sleep(wait);
    lastMb = Date.now();
    const q = `releasegroup:"${lucene(title)}" AND artist:"${lucene(artist)}"`;
    const res = await fetch(`${MB}?query=${encodeURIComponent(q)}&fmt=json&limit=5`);
    if (!res.ok) throw new Error(`MusicBrainz answered ${res.status}`);
    const rg = ((await res.json())["release-groups"] || []).find(g => (g.score || 0) >= 90);
    if (!rg) return null;
    const credit = (rg["artist-credit"] || []).map(c => (c.name || c.artist?.name || "") + (c.joinphrase || "")).join("") || artist;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rg["first-release-date"] || "") ? rg["first-release-date"] : "";
    return { artist: credit, title: rg.title, date, cover: `https://coverartarchive.org/release-group/${rg.id}/front-500` };
}

// ".../album/2160377-wargasm-right-to-remain-violent.php" -> ["wargasm","right","to","remain","violent"]
function slugWords(url) {
    const m = /albumoftheyear\.org\/album\/\d+-([^/?#]+?)(?:\.php)?(?:[?#].*)?$/i.exec(String(url).trim());
    return m ? m[1].split("-").filter(Boolean) : null;
}
// The link doesn't say where the artist ends and the title starts, so try the first few splits.
async function lookupFromLink(url) {
    const w = slugWords(url);
    if (!w || w.length < 2) return null;
    for (let i = 1; i <= Math.min(4, w.length - 1); i++) {
        const hit = await mbSearch(w.slice(0, i).join(" "), w.slice(i).join(" "));
        if (hit) return hit;
    }
    return null;
}

// ── Saving ──
const safeName = s => String(s).replace(/[\\/*?:"<>|#^[\]]/g, "-").replace(/\s+/g, " ").trim();
async function saveEntry(e, oldPath) {
    const lines = ["---", "upcoming: true", `artist: ${JSON.stringify(e.artist)}`, `title: ${JSON.stringify(e.title)}`];
    if (e.date) lines.push(`release_date: ${e.date}`);
    if (e.aoty) lines.push(`aoty: ${JSON.stringify(e.aoty)}`);
    if (e.cover) lines.push(`cover_url: ${JSON.stringify(e.cover)}`);
    lines.push("---", "", "Upcoming release, managed on the [[00 Dashboard/Upcoming|Upcoming]] page.", "");
    const content = lines.join("\n");
    if (!app.vault.getAbstractFileByPath(FOLDER)) await app.vault.createFolder(FOLDER);
    const path = `${FOLDER}/${safeName(e.artist)} - ${safeName(e.title)}.md`;
    const existing = app.vault.getAbstractFileByPath(path);
    if (existing) await app.vault.modify(existing, content);
    else await app.vault.create(path, content);
    if (oldPath && oldPath !== path) {
        const old = app.vault.getAbstractFileByPath(oldPath);
        if (old) await app.vault.delete(old);
    }
}

// ── Look ──
const STYLE_ID = "upcoming-style";
document.getElementById(STYLE_ID)?.remove();
const style = document.head.appendChild(document.createElement("style"));
style.id = STYLE_ID;
style.textContent = `
.up-root { max-width: 900px; }
.up-add { display: inline-block; padding: 10px 18px; border-radius: 999px; background: #7c3aed; color: #fff; font-weight: 700; font-size: 14px; cursor: pointer; margin: 4px 0 18px; }
.up-section { font-size: 12px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; color: rgba(255,255,255,0.5); margin: 18px 0 10px; }
.up-section.today { color: #f59e0b; }
.up-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px; }
.up-card { background: #161616; border-radius: 12px; overflow: hidden; cursor: pointer; border: 2px solid transparent; }
.up-card.today { border-color: #f59e0b; }
.up-cover { aspect-ratio: 1; background: linear-gradient(135deg, #2a2340, #1a1a1a); display: flex; align-items: center; justify-content: center; color: rgba(255,255,255,0.35); font-size: 34px; font-weight: 800; overflow: hidden; }
.up-cover img { width: 100%; height: 100%; object-fit: cover; display: block; pointer-events: none; user-select: none; -webkit-user-drag: none; }
.up-info { padding: 8px 10px 10px; }
.up-title { color: #fff; font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.up-artist { color: #aaa; font-size: 12px; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.up-when { color: #7c8cff; font-size: 11px; font-weight: 700; margin-top: 6px; }
.up-card.today .up-when { color: #f59e0b; }
.up-card.past .up-when { color: #888; }
.up-empty { color: #777; font-size: 14px; padding: 10px 0; line-height: 1.5; }
.up-note { color: #777; font-size: 12px; margin: -4px 0 10px; }
.up-bg { position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,0.7); display: flex; align-items: flex-end; justify-content: center; }
.up-sheet { width: 100%; max-width: 560px; max-height: 92vh; overflow-y: auto; background: #1a1a1a; border-radius: 20px 20px 0 0; padding: 18px 18px 28px; box-sizing: border-box; }
.up-sheet-top { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 14px; }
.up-sheet-head { flex: 1; min-width: 0; }
.up-kicker { font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #777; }
.up-sheet-title { font-size: 18px; font-weight: 800; color: #fff; margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.up-x { width: 36px; height: 36px; border-radius: 10px; background: #333; color: #aaa; display: flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; }
.up-label { font-size: 12px; color: #999; margin: 10px 0 5px; }
.up-input { width: 100%; box-sizing: border-box; padding: 11px 14px; border-radius: 10px; border: 1px solid #444; background: #222; color: #fff; font-size: 15px; }
.up-status { font-size: 13px; color: #aaa; min-height: 18px; margin-top: 8px; }
.up-status.ok { color: #4ade80; } .up-status.bad { color: #f87171; }
.up-row { display: flex; gap: 8px; margin-top: 14px; }
.up-btn { flex: 1; padding: 12px; border-radius: 12px; text-align: center; font-size: 14px; font-weight: 700; color: #ddd; background: #262626; cursor: pointer; }
.up-btn.primary { background: #7c3aed; color: #fff; }
.up-btn.danger { color: #f87171; }
.up-preview { display: flex; gap: 12px; align-items: center; margin-top: 12px; }
.up-preview img { width: 64px; height: 64px; border-radius: 8px; object-fit: cover; background: #222; }
`;

// ── Page ──
const root = dv.container.createDiv({ cls: "up-root" });
function render() {
    root.empty();
    root.createDiv({ cls: "up-add", text: "+ Add upcoming album" }).onclick = () => openForm();
    const all = upcoming();
    const today = all.filter(u => u.date && daysUntil(u.date) === 0);
    const soon = all.filter(u => u.date && daysUntil(u.date) > 0).sort((a, b) => a.date.localeCompare(b.date));
    const tba = all.filter(u => !u.date).sort((a, b) => a.artist.localeCompare(b.artist));
    const past = all.filter(u => u.date && daysUntil(u.date) < 0).sort((a, b) => b.date.localeCompare(a.date));
    if (!all.length) {
        root.createDiv({ cls: "up-empty", text: "Nothing upcoming yet. Find an album on Album of the Year, copy its link, and add it here. You'll get a phone notification the morning it comes out." });
        return;
    }
    const section = (label, list, cls, note) => {
        if (!list.length) return;
        root.createDiv({ cls: "up-section" + (cls ? " " + cls : ""), text: label });
        if (note) root.createDiv({ cls: "up-note", text: note });
        const grid = root.createDiv({ cls: "up-grid" });
        for (const u of list) card(grid, u, cls);
    };
    section("Out today", today, "today", "Favorite it on Tidal and the next sync moves it into your library.");
    section("Coming up", soon);
    section("Date not announced", tba);
    section("Already out", past, "past", "Waiting for you to favorite it on Tidal. Remove it if you've passed on it.");
}

function card(parent, u, cls) {
    const c = parent.createDiv({ cls: "up-card" + (cls ? " " + cls : "") });
    const cover = c.createDiv({ cls: "up-cover" });
    const initials = () => { cover.empty(); cover.setText((u.title[0] || "?").toUpperCase()); };
    if (u.cover) {
        const img = cover.createEl("img");
        img.onerror = initials; // no art on MusicBrainz yet
        img.src = u.cover;
    } else initials();
    const info = c.createDiv({ cls: "up-info" });
    info.createDiv({ cls: "up-title", text: u.title });
    info.createDiv({ cls: "up-artist", text: u.artist });
    info.createDiv({ cls: "up-when", text: whenText(u.date) });
    c.onclick = () => openActions(u);
}

// ── Sheets ──
function sheet(kicker, title) {
    const bg = document.body.createDiv({ cls: "up-bg" });
    const s = bg.createDiv({ cls: "up-sheet" });
    const onKey = e => { if (e.key === "Escape") close(); };
    const close = () => { bg.remove(); document.removeEventListener("keydown", onKey); };
    bg.onclick = e => { if (e.target === bg) close(); };
    document.addEventListener("keydown", onKey);
    const top = s.createDiv({ cls: "up-sheet-top" });
    const head = top.createDiv({ cls: "up-sheet-head" });
    head.createDiv({ cls: "up-kicker", text: kicker });
    head.createDiv({ cls: "up-sheet-title", text: title });
    top.createDiv({ cls: "up-x", text: "✕" }).onclick = close;
    return { s, close };
}

function openActions(u) {
    const { s, close } = sheet(whenText(u.date), `${u.artist} — ${u.title}`);
    const row = s.createDiv({ cls: "up-row" });
    if (u.aoty) row.createDiv({ cls: "up-btn", text: "Album of the Year" }).onclick = () => window.open(u.aoty);
    row.createDiv({ cls: "up-btn", text: "Search Tidal" }).onclick = () => window.open(`https://tidal.com/search?q=${encodeURIComponent(u.artist + " " + u.title)}`);
    const row2 = s.createDiv({ cls: "up-row" });
    row2.createDiv({ cls: "up-btn", text: "Edit" }).onclick = () => { close(); openForm(u); };
    const del = row2.createDiv({ cls: "up-btn danger", text: "Remove" });
    del.onclick = async () => {
        if (del.textContent !== "Tap again to remove") return del.setText("Tap again to remove");
        const f = app.vault.getAbstractFileByPath(u.page.file.path);
        if (f) await app.vault.delete(f);
        close();
        setTimeout(render, 300);
    };
}

function openForm(u = null) {
    const { s, close } = sheet(u ? "Edit upcoming album" : "Add upcoming album", u ? u.title : "Paste an Album of the Year link");
    const entry = u ? { artist: u.artist, title: u.title, date: u.date, aoty: u.aoty, cover: u.cover } : { artist: "", title: "", date: "", aoty: "", cover: "" };
    const field = (label, attrs) => { s.createDiv({ cls: "up-label", text: label }); return s.createEl("input", { cls: "up-input", ...attrs }); };
    const link = field("Album of the Year link", { type: "url", placeholder: "https://www.albumoftheyear.org/album/…", value: entry.aoty });
    const status = s.createDiv({ cls: "up-status" });
    const artist = field("Artist", { type: "text", value: entry.artist });
    const title = field("Title", { type: "text", value: entry.title });
    const date = field("Release date (leave empty if not announced)", { type: "date", value: entry.date });
    const preview = s.createDiv({ cls: "up-preview" });
    const showCover = () => {
        preview.empty();
        if (!entry.cover) return;
        const img = preview.createEl("img");
        img.onerror = () => preview.empty();
        img.src = entry.cover;
        preview.createDiv({ text: "Cover from MusicBrainz", cls: "up-status" });
    };
    showCover();
    const say = (text, kind = "") => { status.setText(text); status.className = "up-status" + (kind ? " " + kind : ""); };

    let busy = false;
    async function run(lookup) {
        if (busy) return;
        busy = true;
        say("Looking it up on MusicBrainz…");
        try {
            const hit = await lookup();
            if (hit) {
                artist.value = hit.artist; title.value = hit.title;
                if (hit.date) date.value = hit.date;
                entry.cover = hit.cover; showCover();
                say(hit.date ? `Found: ${hit.artist} — ${hit.title}, out ${niceDate(hit.date)}` : `Found: ${hit.artist} — ${hit.title} (no release date there yet; add it below)`, "ok");
            } else say("Not on MusicBrainz yet. Fill in the artist, title and date below.", "bad");
        } catch (e) {
            say(`Couldn't reach MusicBrainz (${e.message}). Fill in the details below.`, "bad");
        }
        busy = false;
    }
    link.addEventListener("input", () => {
        if (slugWords(link.value) && !artist.value.trim() && !title.value.trim()) run(() => lookupFromLink(link.value));
    });
    const row = s.createDiv({ cls: "up-row" });
    row.createDiv({ cls: "up-btn", text: "Look up artist + title" }).onclick = () => {
        if (!artist.value.trim() || !title.value.trim()) return say("Type the artist and title first.", "bad");
        run(() => mbSearch(artist.value.trim(), title.value.trim()));
    };
    row.createDiv({ cls: "up-btn primary", text: "Save" }).onclick = async () => {
        const e = { artist: artist.value.trim(), title: title.value.trim(), date: date.value, aoty: link.value.trim(), cover: entry.cover };
        if (!e.artist || !e.title) return say("Artist and title are needed.", "bad");
        try {
            await saveEntry(e, u ? u.page.file.path : null);
            close();
            setTimeout(render, 300);
        } catch (err) {
            say("Could not save: " + err.message, "bad");
        }
    };
    if (!u) setTimeout(() => link.focus(), 50);
}

render();
