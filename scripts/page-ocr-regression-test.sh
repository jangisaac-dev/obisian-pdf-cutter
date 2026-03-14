#!/bin/zsh
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage:
  page-ocr-regression-test.sh "/absolute/path/file.pdf" "/absolute/or/relative/output-dir" \
    --page 6 \
    --expect "인류 최초의 서사시" \
    --expect "인간의 죽음과 운명" \
    --expect "대홍수" \
    --expect "뱀에게 빼앗기는 불멸"

Behavior:
  - Renders one PDF page with Poppler (pdftoppm by default)
  - Runs OwlOCR CLI on the rendered PNG
  - Writes <basename>-pageNNN.png/.txt into the output directory
  - Fails if any expected phrase is missing from OCR output
USAGE
}

if [[ $# -lt 2 ]]; then
  usage
  exit 1
fi

PDF_PATH="$1"
OUT_DIR="$2"
shift 2

PAGE=1
RENDERER="pdftoppm"
EXPECT=()
OWL_BIN="/Applications/OwlOCR.app/Contents/MacOS/OwlOCR"
OWL_TMP="$HOME/Library/Containers/JonLuca-DeCaro.OwlOCR/Data/tmp"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --page)
      PAGE="$2"
      shift 2
      ;;
    --renderer)
      RENDERER="$2"
      shift 2
      ;;
    --expect)
      EXPECT+=("$2")
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
  esac
done

if [[ ! -f "$PDF_PATH" ]]; then
  echo "PDF not found: $PDF_PATH" >&2
  exit 1
fi

if [[ "$RENDERER" != "pdftoppm" && "$RENDERER" != "pdftocairo" ]]; then
  echo "Unsupported renderer: $RENDERER" >&2
  exit 1
fi

if ! [[ "$PAGE" =~ '^[0-9]+$' ]] || [[ "$PAGE" -lt 1 ]]; then
  echo "Invalid page number: $PAGE" >&2
  exit 1
fi

if [[ ! -x "$OWL_BIN" ]]; then
  echo "OwlOCR binary not found or not executable: $OWL_BIN" >&2
  exit 1
fi

mkdir -p "$OUT_DIR" "$OWL_TMP"

PDF_BASE="$(basename "$PDF_PATH" .pdf)"
PAGE_PADDED="$(printf '%03d' "$PAGE")"
OUT_BASE="$OUT_DIR/${PDF_BASE}-page${PAGE_PADDED}"
PNG_PATH="${OUT_BASE}.png"
TXT_PATH="${OUT_BASE}.txt"
ERR_PATH="${OUT_BASE}.stderr.log"
SANDBOX_INPUT="$OWL_TMP/codex-${PDF_BASE}-page${PAGE_PADDED}.png"

rm -f "$PNG_PATH" "$TXT_PATH" "$ERR_PATH" "$SANDBOX_INPUT"

if [[ "$RENDERER" == "pdftocairo" ]]; then
  pdftocairo -f "$PAGE" -l "$PAGE" -singlefile -r 300 -png "$PDF_PATH" "$OUT_BASE"
else
  pdftoppm -f "$PAGE" -l "$PAGE" -singlefile -r 300 -png "$PDF_PATH" "$OUT_BASE"
fi

if [[ ! -s "$PNG_PATH" ]]; then
  echo "Rendered PNG missing: $PNG_PATH" >&2
  exit 1
fi

cp "$PNG_PATH" "$SANDBOX_INPUT"
trap 'rm -f "$SANDBOX_INPUT"' EXIT

"$OWL_BIN" --cli --input "$SANDBOX_INPUT" > "$TXT_PATH" 2> "$ERR_PATH"

if [[ ! -s "$TXT_PATH" ]]; then
  echo "OCR output missing: $TXT_PATH" >&2
  exit 1
fi

STATUS=0
for phrase in "${EXPECT[@]}"; do
  if rg -F -q "$phrase" "$TXT_PATH"; then
    echo "FOUND: $phrase"
  else
    echo "MISS: $phrase" >&2
    STATUS=1
  fi
done

echo "PNG: $PNG_PATH"
echo "TXT: $TXT_PATH"
echo
echo "--- OCR preview ---"
sed -n '1,80p' "$TXT_PATH"

exit "$STATUS"
