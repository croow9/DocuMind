"""Render a coverage badge from the Cobertura report produced by pytest-cov."""

import argparse
from pathlib import Path
from xml.etree import ElementTree


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("badge", type=Path)
    args = parser.parse_args()
    coverage = ElementTree.parse(args.report).getroot().attrib["line-rate"]
    percent = f"{float(coverage):.0%}"

    args.badge.write_text(
        f"""<svg xmlns="http://www.w3.org/2000/svg" width="116" height="20" role="img" aria-label="coverage: {percent}">
  <rect width="116" height="20" rx="4" fill="#40464e"/>
  <path d="M75 0h37a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H75z" fill="#237a57"/>
  <g fill="#fff" font-family="Verdana, sans-serif" font-size="11" text-anchor="middle">
    <text x="37.5" y="14">coverage</text>
    <text x="95.5" y="14">{percent}</text>
  </g>
</svg>
""",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
