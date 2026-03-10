#!/bin/zsh
set -euo pipefail

if [[ $# -lt 2 ]]; then
  cat <<'USAGE'
Usage:
  quick-action-ocr-smoke-test.sh "/absolute/path/file.pdf" "/absolute/or/relative/output-dir"

Behavior:
  - Renders page 1 with pdftoppm at 300 DPI
  - Runs the Finder Quick Action workflow "OwlOCR - 텍스트만 추출"
  - Leaves <basename>-page1.png and <basename>-page1.txt in the output directory
USAGE
  exit 1
fi

PDF_PATH="$1"
OUT_DIR="$2"
WORKFLOW_PATH="${3:-$HOME/Library/Services/OwlOCR - 텍스트만 추출.workflow}"

if [[ ! -f "$PDF_PATH" ]]; then
  echo "PDF not found: $PDF_PATH" >&2
  exit 1
fi

if [[ ! -d "$WORKFLOW_PATH" ]]; then
  echo "Workflow not found: $WORKFLOW_PATH" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
PDF_BASE="$(basename "$PDF_PATH" .pdf)"
OUT_BASE="$OUT_DIR/${PDF_BASE}-page1"
PNG_PATH="${OUT_BASE}.png"
TXT_PATH="${OUT_BASE}.txt"

rm -f "$PNG_PATH" "$TXT_PATH"
pdftoppm -f 1 -l 1 -r 300 -png -singlefile "$PDF_PATH" "$OUT_BASE"
automator -i "$PNG_PATH" "$WORKFLOW_PATH" >/dev/null

if [[ ! -s "$TXT_PATH" ]]; then
  echo "OCR output missing: $TXT_PATH" >&2
  exit 1
fi

echo "PNG: $PNG_PATH"
echo "TXT: $TXT_PATH"
printf '\n--- OCR preview ---\n'
sed -n '1,40p' "$TXT_PATH"
