#!/usr/bin/env python3
"""Switch between two independent presentation stacks; restart Pi afterward."""
import argparse
import json
import os
from pathlib import Path
import tempfile


def configure(settings, style):
    fx = style in ("fx", "fx-color")
    for index, package in enumerate(settings["packages"]):
        source = package if isinstance(package, str) else package["source"]
        if source == "npm:pi-cc-extensions" or source.startswith("npm:pi-cc-extensions@"):
            entry = {"source": source} if isinstance(package, str) else dict(package)
            if fx:
                entry["extensions"] = []
            else:
                if entry.get("extensions") == []:
                    entry.pop("extensions")
            settings["packages"][index] = entry if len(entry) > 1 else source
            break
    else:
        raise ValueError("pi-cc-extensions is not configured; no settings changed")
    cc = "-extensions/assistant-style/index.ts"
    standalone = "-extensions/fx-style/index.ts"
    settings["extensions"] = [item for item in settings.get("extensions", []) if item not in (cc, standalone)] + [cc if fx else standalone]
    settings["theme"] = "fx-color" if style == "fx-color" else "fx-dark" if fx else "claude-code"
    settings["tuiMode"] = "regular" if fx else "fullscreen"
    return settings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("style", choices=("fx", "fx-color", "cc"))
    args = parser.parse_args()
    path = Path(os.environ.get("PI_CODING_AGENT_DIR", Path.home() / ".pi/agent")) / "settings.json"
    settings = configure(json.loads(path.read_text()), args.style)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        json.dump(settings, file, indent=2, ensure_ascii=False)
        file.write("\n")
    temporary.chmod(path.stat().st_mode & 0o777)
    temporary.replace(path)
    print(f"Selected {args.style} presentation. Restart Pi to apply.")


if __name__ == "__main__":
    main()
