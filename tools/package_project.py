"""Collect one project's hand-over package for the engineers.

    python3 tools/package_project.py projects/<developer>/<project> [--no-links]

Reads the project's settings file and the exported files in web/, and writes

    package/<developer>/<project>/   what was made for this project (the catalog's `dataUrl`)
    package/shared/<kit>/            what every project uses: trees, cars, furniture,
                                     textures, decoder (the catalog's `sharedUrl`).
                                     Uploaded once; browsers keep it between projects.

The project folder also holds

    manifest.json   every file with its size, checksum and role, and the project's settings
    links.csv       each selectable apartment of the model and, where ABB Home's
                    data has it, the real apartment it is linked to
    README.md       what the engineer and the admin team do with it

Only what the catalog actually loads is taken (old or source-only files in web/
are left behind). Standard library only. See docs/HANDOVER.md.
"""

import csv
import hashlib
import json
import shutil
import sys
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"

# What the catalog loads, by role. "project": made for this project (model,
# data, lighting, surroundings, plan renders). "shared": the same for every
# project (decoder, furniture, trees, cars, sky and ground textures).
PROJECT = [
    "building.glb", "cells.json", "apartments.json", "site.json", "landmarks.json",
    "light/*", "backdrop/*", "levels/*",
]
# The shared kit's version. Raise it whenever a shared file changes: projects
# already published keep loading the kit they were made with.
KIT = "kit-1"
SHARED = [
    "draco/*", "furniture.glb", "interior/*.webp", "trees.glb", "trees_leaves.webp", "cars.glb",
    "env/asphalt.jpg", "env/grass.jpg", "env/paving.jpg", "env/sky.webp", "env/sky.json",
]


def files(patterns):
    out = []
    for pattern in patterns:
        found = sorted(p for p in WEB.glob(pattern) if p.is_file())
        if not found:
            print(f"  missing: web/{pattern}")
        out.extend(found)
    return out


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fetch_properties(api, building_id):
    """Every residential apartment of one building in ABB Home's data, once each."""
    request = urllib.request.Request(f"{api}buildings/{building_id}/published-spin-viewer", headers={
        "Accept": "application/json", "Origin": "https://test.abbhome.az", "User-Agent": "catalog-packager",
    })
    with urllib.request.urlopen(request, timeout=30) as response:
        data = json.load(response)
    by_id = {}
    for view in data.get("views") or []:
        for polygon in view.get("polygons") or []:
            p = polygon.get("property")
            if p and p.get("propertyType") == "residential":
                by_id[p["propertyId"]] = p
    return list(by_id.values())


def link(apartments, properties):
    """The same pairing as the catalog (viewer/src/catalog/abb.ts): per floor,
    same number of rooms, nearest area; equal ones in number order."""
    links, tied = {}, set()
    for floor in sorted({int(p["floorNumber"]) for p in properties}):
        here = [p for p in properties if int(p["floorNumber"]) == floor]
        for rooms in sorted({p["roomCount"] for p in here}):
            theirs = sorted((p for p in here if p["roomCount"] == rooms), key=lambda p: (p["area"], int(p["propertyNumber"])))
            free = sorted((a for a in apartments if a["floor"] == floor and a["room_count"] == rooms),
                          key=lambda a: (a["area_m2"], a["number"]))
            for p in theirs:
                if not free:
                    break
                best = min(range(len(free)), key=lambda i: (round(abs(free[i]["area_m2"] - p["area"]), 6), i))
                # A guess wherever a second apartment would have fitted about as well.
                close = [a for a in free if abs(abs(a["area_m2"] - p["area"]) - abs(free[best]["area_m2"] - p["area"])) < 0.05]
                twins = [q for q in theirs if abs(q["area"] - p["area"]) < 0.05]
                if len(close) > 1 or len(twins) > 1:
                    tied.add(free[best]["id"])
                links[free.pop(best)["id"]] = p
    return links, tied


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        sys.exit(__doc__)
    source = Path(args[0]).resolve()            # projects/<developer>/<project>[/project.json]
    if source.is_dir():
        source = source / "project.json"
    project = json.loads(source.read_text())
    slug = project["slug"]
    place = source.parent.relative_to(ROOT / "projects")      # <developer>/<project>
    out = ROOT / "package" / place
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)

    def collect(patterns, to):
        listed = []
        for path in files(patterns):
            rel = path.relative_to(WEB)
            (to / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, to / rel)
            listed.append({"path": str(rel), "bytes": path.stat().st_size, "sha256": sha(path)})
        return listed

    manifest_files = collect(PROJECT, out)

    # The shared kit: written once per version, and checked against it afterwards.
    kit = ROOT / "package" / "shared" / KIT
    kit_manifest = kit / "manifest.json"
    if kit_manifest.exists():
        kit_files = json.loads(kit_manifest.read_text())["files"]
        now = {str(p.relative_to(WEB)): sha(p) for p in files(SHARED)}
        if now != {f["path"]: f["sha256"] for f in kit_files}:
            sys.exit(f"The shared files in web/ differ from package/shared/{KIT}: raise KIT in tools/package_project.py")
    else:
        kit_files = collect(SHARED, kit)
        kit_manifest.write_text(json.dumps({"format": 1, "kit": KIT, "made": date.today().isoformat(),
                                            "bytes": sum(f["bytes"] for f in kit_files), "files": kit_files}, indent=1))
    kit_bytes = sum(f["bytes"] for f in kit_files)

    apartments = json.loads((WEB / "apartments.json").read_text())["apartments"]
    cells = json.loads((WEB / "cells.json").read_text())

    # The link table: every selectable apartment, and its real counterpart where the data has one.
    rows, linked, guessed, unmatched_real = [], 0, 0, []
    api = project.get("abb", {}).get("api")
    buildings = project.get("abb", {}).get("buildings", {})
    found, tied = {}, set()
    if api and "--no-links" not in sys.argv:
        for tower, building_id in buildings.items():
            try:
                properties = fetch_properties(api, building_id)
            except Exception as err:            # the service is away: the table is written without it
                print(f"  tower {tower}: building {building_id} did not answer ({err})")
                continue
            mine = [a for a in apartments if a["tower"] == tower]
            links, ties = link(mine, properties)
            found.update(links)
            tied |= ties
            used = {p["propertyId"] for p in links.values()}
            unmatched_real += [(tower, p) for p in properties if p["propertyId"] not in used]
    for a in apartments:
        p = found.get(a["id"])
        linked += p is not None
        guessed += a["id"] in tied
        rows.append({
            "model_id": a["id"], "tower": a["tower"], "building_id": buildings.get(a["tower"], ""), "floor": a["floor"],
            "type": a["type"], "rooms": a["room_count"], "model_area_m2": a["area_m2"],
            "property_id": p["propertyId"] if p else "", "property_number": p["propertyNumber"] if p else "",
            "real_area_m2": p["area"] if p else "", "status": p["status"] if p else "",
            "check": "confirm: a twin of the same size is on this floor" if a["id"] in tied
            else "" if p else "no real apartment linked",
        })
    for tower, p in unmatched_real:
        rows.append({
            "model_id": "", "tower": tower, "building_id": buildings.get(tower, ""), "floor": p["floorNumber"], "type": "",
            "rooms": p["roomCount"], "model_area_m2": "", "property_id": p["propertyId"], "property_number": p["propertyNumber"],
            "real_area_m2": p["area"], "status": p["status"], "check": "real apartment with no place in the model",
        })
    with open(out / "links.csv", "w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)

    total = sum(f["bytes"] for f in manifest_files)
    manifest = {
        "format": 1,
        "project": {k: project[k] for k in ("developer", "project", "slug", "name", "address") if k in project},
        "made": date.today().isoformat(),
        "abb": project.get("abb", {}),
        "site": {"pin": cells["site"]["pin"], "north_bearing": cells["site"]["north_bearing"]},
        "towers": [{"id": t["id"], "building_id": buildings.get(t["id"])} for t in cells["towers"]],
        "counts": {
            "towers": len(cells["towers"]), "floors": len(cells["floors"]), "cells": len(cells["cells"]),
            "apartments": len(apartments), "linked": linked, "links_to_confirm": guessed,
            "real_without_model": len(unmatched_real),
        },
        "ids": "Apartment: <tower>-F<floor, 2 digits>-<type>, e.g. B-F07-2A. Cell: <tower>-F<floor>-<cell>. Both are stable across re-exports.",
        "entry": {"data": ["cells.json", "apartments.json", "site.json", "landmarks.json"], "model": "building.glb"},
        "shared": {"kit": KIT, "path": f"shared/{KIT}/", "bytes": kit_bytes, "files": len(kit_files)},
        "bytes": total,
        "files": manifest_files,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False))
    (out / "README.md").write_text(f"""# {project.get("name", slug)}: 3D catalog package

Made {manifest["made"]} by `tools/package_project.py`. Full guide: `docs/HANDOVER.md` in the catalog repository.

- {len(manifest_files)} files, {total / 1e6:.1f} MB, made for this project. It also needs the shared kit `shared/{KIT}/` ({kit_bytes / 1e6:.1f} MB, the same for every project).
- {len(apartments)} selectable apartments in {len(cells["towers"])} towers.

## Engineer
1. Upload this folder as it is (keep the paths) to the file hosting; serve it with long cache times and CORS for the site.
2. Upload `shared/{KIT}/` the same way, once: later projects reuse it.
3. Give the catalog component this folder's address as `dataUrl` and the kit's as `sharedUrl`.
4. Set the towers' building ids (`manifest.json` → `towers`) and the data service's address.

## Admin
Apartments are linked in ABB Home's admin (`apartments.json` lists the model's). `links.csv` is a first suggestion to pre-fill: rows with a note in `check` need a look.
""")
    print(f"package/shared/{KIT}: {len(kit_files)} files, {kit_bytes / 1e6:.1f} MB")
    print(f"package/{place}: {len(manifest_files)} files, {total / 1e6:.1f} MB; {len(apartments)} apartments, "
          f"{linked} linked, {guessed} to confirm, {len(unmatched_real)} real without a place in the model")


if __name__ == "__main__":
    main()
