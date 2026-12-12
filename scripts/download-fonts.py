"""Download and localize Nunito + Noto Sans SC subsets from Google Fonts.

Run from the repository root: python scripts/download-fonts.py
The generated CSS lives at frontend/src/styles/fonts.css and font files at
frontend/public/assets/fonts/. Google Fonts already splits Noto Sans SC into
~100 unicode-range woff2 chunks, so no local heavy font file is needed.
"""

import concurrent.futures
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
PUB = FRONTEND / "public" / "assets" / "fonts"
STYLES = FRONTEND / "src" / "styles"
UA = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
}

NUNITO_CSS = (
    "https://fonts.googleapis.com/css2?family=Nunito:wght@300;400&display=swap"
)
NOTO_CSS = (
    "https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@300&display=swap"
)


def fetch_text(url: str) -> str:
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40).read().decode("utf-8")


def main() -> None:
    for folder in (PUB / "nunito", PUB / "noto-sans-sc-300"):
        folder.mkdir(parents=True, exist_ok=True)
        for old in folder.glob("*"):
            old.unlink()

    jobs: list[tuple[str, Path]] = []
    nunito_out = fetch_text(NUNITO_CSS)
    for match in re.finditer(r"/\*\s*([^*]+?)\s*\*/\s*(@font-face\s*\{[^}]*\})", nunito_out):
        subset, block = match.group(1).strip(), match.group(2)
        url = re.search(r"url\((https://[^)]+)\)", block).group(1)
        weight = re.search(r"font-weight:\s*(\d+)", block).group(1)
        name = "nunito-{}-{}.woff2".format(weight, subset.replace("-", "_"))
        jobs.append((url, PUB / "nunito" / name))
        nunito_out = nunito_out.replace(url, "/assets/fonts/nunito/" + name, 1)

    noto_out = fetch_text(NOTO_CSS)
    for index, match in enumerate(re.finditer(r"@font-face\s*\{[^}]*\}", noto_out)):
        block = match.group(0)
        url = re.search(r"url\((https://[^)]+)\)", block).group(1)
        name = "noto-sans-sc-300-{:03d}.woff2".format(index)
        jobs.append((url, PUB / "noto-sans-sc-300" / name))
        noto_out = noto_out.replace(url, "/assets/fonts/noto-sans-sc-300/" + name, 1)
    noto_out = noto_out.replace(
        "font-family: 'Noto Sans SC';", "font-family: 'Noto Sans SC Local';"
    )

    def fetch_file(item: tuple[str, Path]) -> tuple[str, int]:
        url, path = item
        data = urllib.request.urlopen(
            urllib.request.Request(url, headers=UA), timeout=40
        ).read()
        path.write_bytes(data)
        return path.name, len(data)

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        results = list(pool.map(fetch_file, jobs))

    (STYLES / "fonts.css").write_text(
        nunito_out.strip() + "\n\n" + noto_out.strip() + "\n", encoding="utf-8"
    )

    sizes = sorted(p.stat().st_size for p in (PUB / "noto-sans-sc-300").glob("*.woff2"))
    print("downloaded:", len(results), "files, total", round(sum(s for _, s in results) / 1048576, 2), "MiB")
    print("noto chunks:", len(sizes), "min/max/avg KB:", round(sizes[0] / 1024), round(sizes[-1] / 1024), round(sum(sizes) / len(sizes) / 1024))


if __name__ == "__main__":
    main()
